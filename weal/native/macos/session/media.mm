#import "media.h"
#import "capture-scope.h"
#import "message-id.h"
#include "../identifiers.h"
#import <CommonCrypto/CommonDigest.h>

using weal::identifierBytes;

static bool positiveInteger(id value, NSUInteger limit) {
    if (![value isKindOfClass:NSNumber.class] ||
        CFGetTypeID((__bridge CFTypeRef)value) == CFBooleanGetTypeID() ||
        CFNumberIsFloatType((__bridge CFNumberRef)value)) return false;
    return [value compare:@0] == NSOrderedDescending && [value compare:@(limit)] != NSOrderedDescending;
}

static NSDictionary *formats(void) {
    static NSDictionary *formats;
    static dispatch_once_t once;
    dispatch_once(&once, ^{
        formats = @{@3:@{@"kind":@"image", @"limit":@(8*1024*1024), @"mime":@[@"image/png"]},
                    @34:@{@"kind":@"voice", @"limit":@(20*1024*1024), @"mime":@[@"audio/wav",@"audio/silk",@"audio/amr"]},
                    @43:@{@"kind":@"video", @"limit":@(16*1024*1024), @"mime":@[@"video/mp4"]},
                    @47:@{@"kind":@"emoticon", @"limit":@(2*1024*1024),
                        @"mime":@[@"image/png",@"image/gif",@"image/jpeg",@"image/x-wxgf"]},
                    @49:@{@"kind":@"file", @"limit":@(8*1024*1024), @"mime":@[@"application/octet-stream"]}};
    });
    return formats;
}

static NSUInteger mediaReadLimit(NSString *kind, id requested) {
    for (NSDictionary *spec in formats().allValues) {
        if ([spec[@"kind"] isEqual:kind] && positiveInteger(requested, [spec[@"limit"] unsignedIntegerValue]))
            return [requested unsignedIntegerValue];
    }
    return 0;
}

static bool incomingParties(NSString *selfID, NSString *chat, NSString *sender) {
    return weal::person(identifierBytes(selfID)) && weal::person(identifierBytes(sender)) && ![selfID isEqual:sender] &&
        (weal::room(identifierBytes(chat)) || [sender isEqual:chat]);
}

BOOL wealValidMediaRequest(NSDictionary *request, NSDictionary *scope) {
    return [request isKindOfClass:NSDictionary.class] && [scope[@"self_id"] isEqual:request[@"self_id"]] &&
        incomingParties(scope[@"self_id"], request[@"conversation_id"], request[@"sender_wxid"]) &&
        validServerID(request[@"server_id"]) && mediaReadLimit(request[@"kind"], request[@"max_bytes"]) > 0 &&
        ([request[@"kind"] isEqual:@"file"] ? wealValidMediaFileName(request[@"file_name"]) : request[@"file_name"] == nil);
}

BOOL wealMediaKindsAllow(NSArray *kinds, NSString *kind, NSString *fileName) {
    if (![kinds isKindOfClass:NSArray.class] || !kind || ![kinds containsObject:kind]) return NO;
    if (![kind isEqual:@"file"]) return fileName == nil;
    if (!wealValidMediaFileName(fileName)) return NO;
    NSString *content = wealMediaFileContentKind(fileName);
    return !content || [kinds containsObject:content];
}

NSDictionary *wealMediaEvent(NSDictionary *header, NSDictionary *scope) {
    if (!wealCaptureMatches(header, scope) || (header[@"post_type"] && ![header[@"post_type"] isEqual:@"message"]) ||
        (header[@"is_self"] && ![header[@"is_self"] isEqual:@NO])) return nil;
    id type = header[@"native_type"];
    if (!positiveInteger(type, UINT32_MAX) || !positiveInteger(header[@"time"], UINT32_MAX)) return nil;
    BOOL appEmoticon = [type isEqual:@49] && [header[@"native_subtype"] isEqual:@8];
    NSString *kind = appEmoticon ? @"emoticon" : formats()[type][@"kind"];
    BOOL file = [kind isEqual:@"file"];
    if (file && (!positiveInteger(header[@"native_subtype"], 6) || ![header[@"native_subtype"] isEqual:@6] ||
        !wealValidMediaFileName(header[@"file_name"]))) return nil;
    NSString *selfID = scope[@"self_id"], *chat = header[@"from_wxid"], *sender = header[@"sender_wxid"];
    NSString *messageID = incomingServerID(header[@"message_id"]);
    if (!kind || !messageID || ![selfID isEqual:header[@"to_wxid"]] || !incomingParties(selfID, chat, sender)) return nil;
    bool group = weal::room(identifierBytes(chat));
    NSMutableDictionary *media = [@{@"kind":kind} mutableCopy];
    if (file) media[@"name"] = header[@"file_name"];
    NSMutableDictionary *event = [@{@"post_type":@"message", @"message_type":group ? @"group" : @"private",
        @"self_id":selfID, @"user_id":sender, @"sender":@{@"user_id":sender},
        @"target_id":chat, @"from_wxid":chat, @"to_wxid":selfID, @"sender_wxid":sender,
        @"message_id":messageID, @"time":header[@"time"],
        @"message":@[@{@"type":@"weal_native_media", @"data":media}]} mutableCopy];
    if (file) { event[@"native_subtype"] = @6; event[@"file_name"] = header[@"file_name"]; }
    if (appEmoticon) { event[@"native_type"] = @49; event[@"native_subtype"] = @8; }
    if (group) event[@"group_id"] = chat;
    return event;
}

static NSDictionary *matchingFormat(NSDictionary *header, NSDictionary *request, NSDictionary *scope) {
    if (!wealValidMediaRequest(request, scope)) return nil;
    NSDictionary *original = wealMediaEvent(header, scope);
    if (!original) return nil;
    NSDictionary *spec = formats()[[header[@"native_type"] isEqual:@49] && [header[@"native_subtype"] isEqual:@8] ? @47 : header[@"native_type"]];
    if (!original || ![spec[@"kind"] isEqual:request[@"kind"]] ||
        ![original[@"message_id"] isEqual:request[@"server_id"]] ||
        ![original[@"target_id"] isEqual:request[@"conversation_id"]] ||
        ![original[@"sender_wxid"] isEqual:request[@"sender_wxid"]] ||
        ([spec[@"kind"] isEqual:@"file"] && ![header[@"file_name"] isEqual:request[@"file_name"]])) return nil;
    return spec;
}

static NSUInteger deliveryLimit(NSDictionary *request, id mime) {
    NSUInteger limit = mediaReadLimit(request[@"kind"], request[@"max_bytes"]);
    if ([mime isEqual:@"image/x-wxgf"]) return MIN(limit, NSUInteger{1024 * 1024});
    if ([request[@"kind"] isEqual:@"file"] && [wealMediaFileContentKind(request[@"file_name"]) isEqual:@"emoticon"])
        limit = MIN(limit, NSUInteger{2 * 1024 * 1024});
    return limit;
}

static BOOL publicEmoticonTransport(NSDictionary *record) {
    id native = record[@"native_download"];
    if (!native || CFGetTypeID((__bridge CFTypeRef)native) != CFBooleanGetTypeID()) return NO;
    return [native boolValue] ? [record[@"transport"] isEqual:@"native_emoticon_cache"] :
        [@[@"public_https", @"public_http_md5"] containsObject:record[@"transport"] ?: NSNull.null];
}

BOOL wealMediaDescriptorMatches(NSDictionary *descriptor, NSDictionary *header, NSDictionary *request, NSDictionary *scope) {
    NSDictionary *spec = matchingFormat(header, request, scope);
    if (!spec || ![descriptor isKindOfClass:NSDictionary.class] || ![descriptor[@"kind"] isEqual:spec[@"kind"]] ||
        ![spec[@"mime"] containsObject:descriptor[@"mime"] ?: NSNull.null] ||
        !positiveInteger(descriptor[@"size"], deliveryLimit(request, descriptor[@"mime"])) ||
        ([spec[@"kind"] isEqual:@"emoticon"] && !publicEmoticonTransport(descriptor))) return NO;
    NSString *hash = descriptor[@"sha256"];
    if (![hash isKindOfClass:NSString.class] || hash.length != 64 ||
        [hash rangeOfString:@"^[a-f0-9]{64}$" options:NSRegularExpressionSearch].location == NSNotFound) return NO;
    return [spec[@"kind"] isEqual:@"file"] ? [descriptor[@"name"] isEqual:header[@"file_name"]] : descriptor[@"name"] == nil;
}

NSDictionary *wealMediaReply(NSDictionary *asset, NSDictionary *request, NSDictionary *scope) {
    if (![asset isKindOfClass:NSDictionary.class] || ![scope isEqual:asset[@"scope"]]) return nil;
    NSDictionary *header = asset[@"header"];
    NSDictionary *spec = matchingFormat(header, request, scope);
    if (!spec) return nil;
    NSString *kind = spec[@"kind"], *mime = asset[@"mime"];
    NSUInteger limit = deliveryLimit(request, mime);
    NSData *bytes = asset[@"bytes"];
    if (![kind isEqual:request[@"kind"]] || ![mime isKindOfClass:NSString.class] || ![spec[@"mime"] containsObject:mime] ||
        ![bytes isKindOfClass:NSData.class] || !bytes.length || bytes.length > limit ||
        ([kind isEqual:@"emoticon"] && !publicEmoticonTransport(asset))) return nil;
    // Hash and transmit the same immutable snapshot, including for mutable source buffers.
    bytes = [bytes copy];
    if (!bytes.length || bytes.length > limit) return nil;
    unsigned char digest[CC_SHA256_DIGEST_LENGTH];
    CC_SHA256(bytes.bytes, (CC_LONG)bytes.length, digest);
    NSMutableString *hex = [NSMutableString stringWithCapacity:2*sizeof(digest)];
    for (unsigned char byte : digest) [hex appendFormat:@"%02x", (unsigned)byte];
    NSMutableDictionary *descriptor = [@{@"kind":kind, @"size":@(bytes.length), @"mime":[mime copy], @"sha256":hex} mutableCopy];
    if ([kind isEqual:@"file"]) descriptor[@"name"] = [header[@"file_name"] copy];
    if ([kind isEqual:@"emoticon"]) {
        descriptor[@"transport"] = [asset[@"transport"] copy]; descriptor[@"native_download"] = asset[@"native_download"];
    }
    return @{@"descriptor":descriptor, @"bytes":bytes};
}
