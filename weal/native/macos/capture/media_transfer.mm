#import "media_transfer.h"
#import "../session/media.h"
#import "video_asset.h"
#import "native_emoticon.h"
#import "native_emoticon_cache.h"
#import "native_voice.h"
#import <ImageIO/ImageIO.h>
#include <atomic>

namespace {
constexpr NSUInteger Transfers = 6, RetainedBytes = 32 * 1024 * 1024, ChunkBytes = 65536;
// Wendi admits an original for five minutes. Keep its native descriptor for
// that full interval, including replies that spend time generating text.
constexpr NSTimeInterval Lifetime = 40, OriginalLifetime = 300;
// Main-thread accounting, shared across subscriptions. A revoked session must
// not leave an unbounded series of conversion queues behind when reconnected.
NSUInteger conversionCount = 0, conversionBytes = 0;
dispatch_queue_t conversionQueue() {
    static dispatch_queue_t queue;
    static dispatch_once_t once;
    dispatch_once(&once, ^{ queue = dispatch_queue_create("org.wendi.weal.media-conversion", DISPATCH_QUEUE_SERIAL); });
    return queue;
}
bool integer(id value, NSUInteger limit, bool zero = false) {
    return [value isKindOfClass:NSNumber.class] && CFGetTypeID((__bridge CFTypeRef)value) != CFBooleanGetTypeID() &&
        !CFNumberIsFloatType((__bridge CFNumberRef)value) &&
        [value compare:@(zero ? 0 : 1)] != NSOrderedAscending && [value compare:@(limit)] != NSOrderedDescending;
}
NSArray *route(NSDictionary *request) {
    return @[request[@"conversation_id"], request[@"sender_wxid"], request[@"server_id"]];
}
NSString *kindForType(uint32_t type) { return type == 34 ? @"voice" : type == 47 ? @"emoticon" : type == 3 ? @"image" : (type == 43 ? @"video" : (type == 49 ? @"file" : nil)); }
NSString *kindForOriginal(const WEALNativeAttachment &original) { return original.convertedEmoticon ? @"emoticon" : kindForType(original.nativeType); }
void cancelLater(NSString *token) {
    if (!token) return;
    // close/expiry can run on the message thread. Never call the main-thread
    // native cancellation function while holding the capture session's lock.
    dispatch_async(dispatch_get_main_queue(), ^{ wealCancelNativeAttachment(token); });
}
struct ImageOutput { __strong NSMutableData *data; NSUInteger limit; bool overflow = false; };
size_t appendImage(void *context, const void *bytes, size_t count) {
    auto &out = *static_cast<ImageOutput *>(context);
    if (out.overflow || count > out.limit - out.data.length) { out.overflow = true; return 0; }
    [out.data appendBytes:bytes length:count];
    return count;
}
NSData *normalizedImage(NSData *bytes, NSUInteger limit) {
    // Decode real pixels. Encrypted/custom containers and animated sources are
    // rejected; changing a MIME label is never a format conversion.
    NSDictionary *options = @{(__bridge NSString *)kCGImageSourceShouldCache:@NO};
    CGImageSourceRef source = CGImageSourceCreateWithData((__bridge CFDataRef)bytes, (__bridge CFDictionaryRef)options);
    if (!source) return nil;
    NSDictionary *properties = CFBridgingRelease(CGImageSourceCopyPropertiesAtIndex(source, 0, nullptr));
    id width = properties[(__bridge NSString *)kCGImagePropertyPixelWidth];
    id height = properties[(__bridge NSString *)kCGImagePropertyPixelHeight];
    if (CGImageSourceGetCount(source) != 1 || CGImageSourceGetStatus(source) != kCGImageStatusComplete ||
        !integer(width, 8192) || !integer(height, 8192) ||
        [width unsignedLongLongValue] * [height unsignedLongLongValue] > 24 * 1024 * 1024) {
        CFRelease(source); return nil;
    }
    NSDictionary *decode = @{(__bridge NSString *)kCGImageSourceCreateThumbnailFromImageAlways:@YES,
        (__bridge NSString *)kCGImageSourceCreateThumbnailWithTransform:@YES,
        (__bridge NSString *)kCGImageSourceShouldCacheImmediately:@YES,
        (__bridge NSString *)kCGImageSourceThumbnailMaxPixelSize:@(MAX([width unsignedIntegerValue], [height unsignedIntegerValue]))};
    CGImageRef pixels = CGImageSourceCreateThumbnailAtIndex(source, 0, (__bridge CFDictionaryRef)decode);
    CFRelease(source);
    if (!pixels) return nil;
    ImageOutput output{[NSMutableData new], limit};
    CGDataConsumerCallbacks callbacks{appendImage, nullptr};
    CGDataConsumerRef consumer = CGDataConsumerCreate(&output, &callbacks);
    CGImageDestinationRef destination = consumer ? CGImageDestinationCreateWithDataConsumer(consumer, CFSTR("public.png"), 1, nullptr) : nullptr;
    bool completed = false;
    if (destination) {
        CGImageDestinationAddImage(destination, pixels, nullptr);
        completed = CGImageDestinationFinalize(destination);
        CFRelease(destination);
    }
    if (consumer) CFRelease(consumer);
    CGImageRelease(pixels);
    return completed && !output.overflow && output.data.length ? [output.data copy] : nil;
}
}

@interface WEALMediaOriginal : NSObject {
@public
    WEALNativeAttachment native;
}
@property(nonatomic, copy) NSDictionary *header;
@property(nonatomic) NSTimeInterval expires;
@end
@implementation WEALMediaOriginal
@end

@interface WEALMediaTransfer : NSObject {
@public
    std::atomic<bool> revoked;
}
@property(nonatomic, copy) NSString *identifier, *nativeToken;
@property(nonatomic, copy) NSDictionary *request, *header, *descriptor;
@property(nonatomic, copy) NSData *bytes;
@property(nonatomic) NSTimeInterval expires;
@property(nonatomic) NSUInteger offset;
@end
@implementation WEALMediaTransfer
- (instancetype)init {
    if ((self = [super init])) revoked.store(false);
    return self;
}
@end

@implementation WEALCaptureMedia {
    NSDictionary *_scope;
    NSSet<NSString *> *_kinds;
    BOOL (^_authorize)(void);
    NSMutableDictionary<NSArray *, WEALMediaOriginal *> *_originals;
    NSMutableDictionary<NSString *, WEALMediaTransfer *> *_transfers;
    NSUInteger _retained;
    std::atomic<bool> _closed;
}
- (instancetype)initWithScope:(NSDictionary *)scope kinds:(NSArray<NSString *> *)kinds authorize:(BOOL (^)(void))authorize {
    if (!(self = [super init]) || !scope || ![kinds isKindOfClass:NSArray.class] || !authorize) return nil;
    _closed.store(false);
    _scope = [scope copy]; _kinds = [NSSet setWithArray:kinds]; _authorize = [authorize copy];
    _originals = [NSMutableDictionary new]; _transfers = [NSMutableDictionary new];
    return self;
}
- (BOOL)allowed { return !_closed.load() && _scope && _authorize && _authorize(); }
- (void)remove:(WEALMediaTransfer *)transfer {
    if (!transfer || _transfers[transfer.identifier] != transfer) return;
    transfer->revoked.store(true);
    _retained -= transfer.bytes.length;
    [_transfers removeObjectForKey:transfer.identifier];
    cancelLater(transfer.nativeToken);
}
- (void)expire {
    if (!NSThread.isMainThread) return;
    NSTimeInterval now = NSProcessInfo.processInfo.systemUptime;
    for (NSArray *key in _originals.allKeys) if (_originals[key].expires <= now) [_originals removeObjectForKey:key];
    for (WEALMediaTransfer *transfer in _transfers.allValues) if (transfer.expires <= now) [self remove:transfer];
}
- (void)close {
    _closed.store(true);
    if (!NSThread.isMainThread) {
        dispatch_async(dispatch_get_main_queue(), ^{ [self close]; });
        return;
    }
    _scope = nil; _kinds = nil; _authorize = nil;
    for (WEALMediaTransfer *transfer in _transfers.allValues) [self remove:transfer];
    [_originals removeAllObjects];
}
- (void)dealloc {
    for (WEALMediaTransfer *transfer in _transfers.allValues) cancelLater(transfer.nativeToken);
}
- (BOOL)remember:(const WEALNativeAttachment &)original header:(NSDictionary *)header {
    if (!NSThread.isMainThread) return NO;
    [self expire];
    NSString *kind = kindForOriginal(original);
    BOOL validFields = original.nativeType == 34 ? wealNativeVoiceOriginalValid(original) : [kind isEqual:@"emoticon"] ?
        (wealPublicEmoticonOriginalValid(original) || wealCachedEmoticonOriginalValid(original)) :
        (!original.fileID.empty() && original.fileID.size() <= 65536 && !original.aesKey.empty() && original.aesKey.size() <= 256 &&
         original.expectedBytes && original.expectedBytes <= 64 * 1024 * 1024 && !original.publicURL && !original.publicMD5);
    if (![self allowed] || !wealMediaKindsAllow(_kinds.allObjects, kind, original.fileName) || ![original.scope isEqual:_scope] ||
        ![header[@"native_type"] isEqual:@(original.nativeType)] ||
        !validFields) return NO;
    NSDictionary *event = wealMediaEvent(header, _scope);
    if (![event[@"target_id"] isEqual:original.conversation] ||
        ![event[@"sender_wxid"] isEqual:original.sender] || ![event[@"message_id"] isEqual:original.serverID] ||
        ([kind isEqual:@"file"] && ![header[@"file_name"] isEqual:original.fileName])) return NO;
    NSArray *key = @[original.conversation, original.sender, original.serverID];
    if (_originals[key]) return NO; // Duplicate delivery must not replace retained credentials.
    if (_originals.count >= 128) return NO;
    auto *record = [WEALMediaOriginal new]; record->native = original;
    record->native.scope = _scope;
    record->native.conversation = [original.conversation copy];
    record->native.sender = [original.sender copy]; record->native.serverID = [original.serverID copy];
    record->native.fileName = [original.fileName copy];
    record->native.publicURL = [original.publicURL copy]; record->native.publicMD5 = [original.publicMD5 copy];
    record->native.inlineAudio = [original.inlineAudio copy];
    // Allow-list the public header, even when a caller also holds private fields.
    NSMutableDictionary *clean = [_scope mutableCopy];
    for (NSString *name in @[@"message_id", @"time", @"from_wxid", @"to_wxid", @"sender_wxid"])
        clean[name] = [event[name] copy];
    clean[@"native_type"] = @(original.nativeType);
    if (original.convertedEmoticon) clean[@"native_subtype"] = @8;
    else if (original.nativeType == 49) { clean[@"native_subtype"] = @6; clean[@"file_name"] = record->native.fileName; }
    record.header = clean;
    record.expires = NSProcessInfo.processInfo.systemUptime + OriginalLifetime;
    _originals[key] = record;
    return YES;
}
- (void)finish:(NSDictionary *)asset transfer:(WEALMediaTransfer *)transfer scope:(NSDictionary *)scope {
    if (_transfers[transfer.identifier] != transfer) return;
    NSDictionary *reply = asset ? wealMediaReply(asset, transfer.request, scope) : nil;
    NSData *bytes = reply[@"bytes"];
    if (!reply || ![self allowed] || transfer.expires <= NSProcessInfo.processInfo.systemUptime ||
        bytes.length > RetainedBytes - _retained) { [self remove:transfer]; return; }
    transfer.bytes = bytes; transfer.descriptor = reply[@"descriptor"];
    _retained += bytes.length;
}
- (BOOL)beginEmoticon:(WEALMediaOriginal *)original transfer:(WEALMediaTransfer *)transfer {
    if (original->native.origin == WEALNativeAttachmentOrigin::CachedEmoticon270645)
        return [self beginCachedEmoticon:original transfer:transfer];
    constexpr NSUInteger reserve = 2 * 1024 * 1024;
    if (conversionCount >= Transfers || reserve > 256 * 1024 * 1024 - conversionBytes ||
        !wealPublicEmoticonOriginalValid(original->native)) return NO;
    conversionCount++; conversionBytes += reserve;
    NSDictionary *scope = _scope;
    WEALNativeAttachment captured = original->native;
    NSUInteger limit = [transfer.request[@"max_bytes"] unsignedIntegerValue];
    __weak WEALCaptureMedia *weakSelf = self;
    dispatch_async(conversionQueue(), ^{ @autoreleasepool {
        BOOL (^active)(void) = ^BOOL {
            WEALCaptureMedia *owner = weakSelf;
            return owner && !owner->_closed.load() && !transfer->revoked.load() &&
                transfer.expires > NSProcessInfo.processInfo.systemUptime;
        };
        NSDictionary *resource = nil;
        @try { try {
            if (active()) resource = wealReadPublicEmoticon(captured, limit, active);
        } catch (...) {} } @catch (NSException *) {}
        dispatch_async(dispatch_get_main_queue(), ^{
            conversionCount--; conversionBytes -= reserve;
            WEALCaptureMedia *owner = weakSelf;
            if (!owner || owner->_transfers[transfer.identifier] != transfer) return;
            if (!resource && [owner beginCachedEmoticon:original transfer:transfer]) return;
            NSDictionary *asset = resource ? @{@"scope":scope, @"header":transfer.header,
                @"mime":resource[@"mime"], @"bytes":resource[@"bytes"],
                @"transport":resource[@"transport"], @"native_download":resource[@"native_download"]} : nil;
            [owner finish:asset transfer:transfer scope:scope];
        });
    }});
    return YES;
}
- (BOOL)beginCachedEmoticon:(WEALMediaOriginal *)original transfer:(WEALMediaTransfer *)transfer {
    WEALNativeAttachment cached = original->native;
    cached.origin = WEALNativeAttachmentOrigin::CachedEmoticon270645;
    cached.publicURL = nil;
    if (!wealCachedEmoticonOriginalValid(cached)) return NO;
    NSDictionary *scope = _scope;
    __weak WEALCaptureMedia *weakSelf = self;
    return wealReadNativeEmoticonCache(cached, [transfer.request[@"max_bytes"] unsignedIntegerValue], ^BOOL {
        WEALCaptureMedia *owner = weakSelf;
        return owner && !owner->_closed.load() && !transfer->revoked.load() &&
            transfer.expires > NSProcessInfo.processInfo.systemUptime;
    }, ^(NSDictionary *resource) {
        WEALCaptureMedia *owner = weakSelf;
        if (!owner || owner->_transfers[transfer.identifier] != transfer) return;
        NSDictionary *asset = resource ? @{@"scope":scope, @"header":transfer.header,
            @"mime":resource[@"mime"], @"bytes":resource[@"bytes"],
            @"transport":resource[@"transport"], @"native_download":resource[@"native_download"]} : nil;
        [owner finish:asset transfer:transfer scope:scope];
    });
}
- (NSDictionary *)begin:(NSDictionary *)request {
    if (!wealValidMediaRequest(request, _scope) ||
        !wealMediaKindsAllow(_kinds.allObjects, request[@"kind"], request[@"file_name"]) || _transfers.count >= Transfers) return nil;
    WEALMediaOriginal *original = _originals[route(request)];
    if (!original || ![kindForOriginal(original->native) isEqual:request[@"kind"]]) return nil;
    BOOL video = original->native.nativeType == 43, file = original->native.nativeType == 49 && !original->native.convertedEmoticon;
    if (file && ![original->native.fileName isEqual:request[@"file_name"]]) return nil;
    NSUInteger limit = [request[@"max_bytes"] unsignedIntegerValue];
    if ((video || file) && original->native.expectedBytes > limit) return nil;
    auto *transfer = [WEALMediaTransfer new];
    transfer.identifier = NSUUID.UUID.UUIDString; transfer.header = original.header; transfer.request = request;
    transfer.expires = NSProcessInfo.processInfo.systemUptime + Lifetime;
    _transfers[transfer.identifier] = transfer;
    if (original->native.nativeType == 34) {
        // The network message already supplied the complete, copied audio.
        // Keep codec work out of WeChat; the companion validates/decodes the
        // exact bytes with the bundled helper before transcription.
        if (!wealNativeVoiceOriginalValid(original->native) || original->native.inlineAudio.length > limit) {
            [self remove:transfer]; return nil;
        }
        NSDictionary *asset = @{@"scope":_scope, @"header":transfer.header,
            @"mime":wealVoiceContainer(original->native.inlineAudio), @"bytes":original->native.inlineAudio};
        [self finish:asset transfer:transfer scope:_scope];
        if (_transfers[transfer.identifier] != transfer) return nil;
        return @{@"transfer_id":transfer.identifier, @"state":@"pending"};
    }
    if (original->native.nativeType == 47 || original->native.convertedEmoticon) {
        // Public resource I/O never enters the authenticated C2C downloader.
        if (![self beginEmoticon:original transfer:transfer]) { [self remove:transfer]; return nil; }
        return @{@"transfer_id":transfer.identifier, @"state":@"pending"};
    }
    NSDictionary *scope = _scope;
    __weak WEALCaptureMedia *weakSelf = self;
    NSString *token = wealDownloadNativeAttachment(original->native, video || file ? limit : 64 * 1024 * 1024, ^BOOL {
        WEALCaptureMedia *owner = weakSelf;
        return owner && [owner allowed] && owner->_transfers[transfer.identifier] == transfer &&
            [owner->_scope isEqual:scope] && transfer.expires > NSProcessInfo.processInfo.systemUptime;
    }, ^(NSData *bytes) {
        WEALCaptureMedia *owner = weakSelf;
        if (!owner || owner->_transfers[transfer.identifier] != transfer) return;
        if (!bytes || ![owner allowed] || conversionCount >= Transfers || bytes.length > 256 * 1024 * 1024 - conversionBytes) {
            [owner remove:transfer]; return;
        }
        conversionCount++; conversionBytes += bytes.length;
        dispatch_async(conversionQueue(), ^{ @autoreleasepool {
            WEALCaptureMedia *active = weakSelf;
            NSData *converted = nil;
            if (active && !active->_closed.load() && transfer.expires > NSProcessInfo.processInfo.systemUptime) {
                @try { try {
                    // File bytes remain octet-stream: the existing document,
                    // GIF or MP4 consumer must validate the actual content.
                    // A file extension is not a successful format validation.
                    converted = file ? (bytes.length <= limit ? [bytes copy] : nil) : video ? wealValidatedVideo(bytes, limit, ^BOOL {
                        WEALCaptureMedia *live = weakSelf;
                        return live && !live->_closed.load() && !transfer->revoked.load() &&
                            transfer.expires > NSProcessInfo.processInfo.systemUptime;
                    }) : normalizedImage(bytes, limit);
                } catch (...) {} } @catch (NSException *) {}
            }
            dispatch_async(dispatch_get_main_queue(), ^{
                conversionCount--; conversionBytes -= bytes.length;
                WEALCaptureMedia *current = weakSelf;
                if (!current || current->_transfers[transfer.identifier] != transfer) return;
                NSDictionary *asset = converted ? @{@"scope":scope, @"header":transfer.header,
                    @"mime":file ? @"application/octet-stream" : (video ? @"video/mp4" : @"image/png"), @"bytes":converted} : nil;
                [current finish:asset transfer:transfer scope:scope];
            });
        }});
    });
    if (!token) { [self remove:transfer]; return nil; }
    transfer.nativeToken = token;
    return @{@"transfer_id":transfer.identifier, @"state":@"pending"};
}
- (NSDictionary *)command:(NSString *)operation arguments:(NSDictionary *)arguments {
    if (!NSThread.isMainThread || ![self allowed] || ![arguments isKindOfClass:NSDictionary.class]) return nil;
    [self expire];
    if ([operation isEqual:@"media_begin"]) return [self begin:arguments];
    NSString *identifier = arguments[@"transfer_id"];
    if (![identifier isKindOfClass:NSString.class]) return nil;
    WEALMediaTransfer *transfer = _transfers[identifier];
    if (!transfer) return nil;
    if ([operation isEqual:@"media_cancel"]) { [self remove:transfer]; return @{@"cancelled":@YES}; }
    if ([operation isEqual:@"media_poll"]) {
        if (!transfer.bytes) return @{@"transfer_id":identifier, @"state":@"pending"};
        return @{@"transfer_id":identifier, @"state":@"ready", @"scope":_scope,
            @"header":transfer.header, @"asset":transfer.descriptor};
    }
    if (![operation isEqual:@"media_chunk"] || !transfer.bytes || !integer(arguments[@"offset"], transfer.bytes.length, true) ||
        [arguments[@"offset"] unsignedIntegerValue] != transfer.offset) return nil;
    NSUInteger count = MIN(ChunkBytes, transfer.bytes.length - transfer.offset);
    if (!count) return nil;
    NSData *chunk = [transfer.bytes subdataWithRange:NSMakeRange(transfer.offset, count)];
    NSDictionary *reply = @{@"transfer_id":identifier, @"offset":@(transfer.offset),
        @"data":[chunk base64EncodedStringWithOptions:0], @"done":@(transfer.offset + count == transfer.bytes.length)};
    transfer.offset += count;
    if (transfer.offset == transfer.bytes.length) [self remove:transfer];
    return reply;
}
@end
