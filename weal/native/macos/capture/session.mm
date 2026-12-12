#import "session.h"
#import "native_contacts.h"
#import "native_contacts_query.h"
#import "native_sent_text.h"
#import "history.h"
#import "media_transfer.h"
#import "native_image.h"
#import "native_video.h"
#import "native_file.h"
#import "native_emoticon.h"
#import "native_emoticon_cache.h"
#import "native_voice.h"
#import "../quote-media.h"
#import "../session/media.h"
#include "../identifiers.h"
#include <array>
#include <vector>
#include <libproc.h>
#include <unistd.h>

static NSDictionary *ownInstance(void) {
    struct proc_bsdinfo info = {};
    if (proc_pidinfo(getpid(), PROC_PIDTBSDINFO, 0, &info, sizeof(info)) != sizeof(info)) return nil;
    return @{@"pid":@(getpid()), @"started_us":@(info.pbi_start_tvsec * 1000000ULL + info.pbi_start_tvusec)};
}

static BOOL bootstrapKey(NSString *key) {
    if (![key isKindOfClass:NSString.class] || key.length != 64) return NO;
    return [key rangeOfCharacterFromSet:[[NSCharacterSet characterSetWithCharactersInString:@"0123456789abcdef"] invertedSet]].location == NSNotFound;
}

static BOOL sameKey(NSString *left, NSString *right) {
    if (!bootstrapKey(left) || !bootstrapKey(right)) return NO;
    unsigned different = 0;
    for (NSUInteger i = 0; i < 64; i++) different |= [left characterAtIndex:i] ^ [right characterAtIndex:i];
    return different == 0;
}

@interface WEALCaptureSession ()
- (BOOL)readCommand;
- (BOOL)admitConversation:(NSString *)chat;
- (BOOL)receiveNativeAttachment:(const WEALNativeAttachment &)original header:(NSDictionary *)header quote:(NSDictionary *)quote;
@end

static void controlReady(CFFileDescriptorRef fd, CFOptionFlags, void *context) {
    @autoreleasepool {
        WEALCaptureSession *session = (__bridge WEALCaptureSession *)context;
        if ([session readCommand]) CFFileDescriptorEnableCallBacks(fd, kCFFileDescriptorReadCallBack);
        else [session close];
    }
}

@implementation WEALCaptureSession {
    WEALCapturedEventStream *_stream;
    WEALCaptureLoginSnapshot _snapshot;
    NSString *_key, *_subscription;
    NSDictionary *_instance, *_scope;
    NSMutableSet<NSString *> *_chats;
    BOOL _accountWide;
    NSDictionary *_permissions;
    WEALCaptureSendGate *_sendGate;
    BOOL _authenticated;
    CFFileDescriptorRef _descriptor;
    CFRunLoopSourceRef _source;
    NSTimer *_watchdog;
    NSTimeInterval _opened;
    NSArray *_directory;
    NSDictionary *_directoryScope;
    NSString *_directoryCursor, *_directorySource;
    BOOL _directoryComplete, _directoryLoading, _directoryFailed;
    NSUInteger _directoryOffset;
    NSTimeInterval _directoryExpires;
    WEALCaptureMedia *_media;
    WEALCaptureHistory *_history;
    WEALCaptureHistoryInterval *_intervalHistory;
    NSUInteger _pendingMediaAdmissions;
}
- (instancetype)initWithSocket:(int)socket peerPID:(pid_t)peer bootstrapKey:(NSString *)key
                 loginSnapshot:(WEALCaptureLoginSnapshot)snapshot {
    return [self initWithSocket:socket peerPID:peer bootstrapKey:key loginSnapshot:snapshot sendGate:nil];
}
- (instancetype)initWithSocket:(int)socket peerPID:(pid_t)peer bootstrapKey:(NSString *)key
                 loginSnapshot:(WEALCaptureLoginSnapshot)snapshot sendGate:(WEALCaptureSendGate *)gate {
    if (!(self = [super init])) return nil;
    if (!NSThread.isMainThread || !bootstrapKey(key) || !snapshot) return nil;
    _stream = [[WEALCapturedEventStream alloc] initWithSocket:socket peerPID:peer];
    _instance = ownInstance();
    if (!_stream || !_instance) return nil;
    _key = [key copy];
    _snapshot = [snapshot copy];
    _sendGate = gate;
    return self;
}
- (void)dealloc { [self close]; }
- (void)clearDirectory {
    _directory = nil; _directoryScope = nil; _directoryCursor = nil; _directoryOffset = 0;
    _directorySource = nil; _directoryComplete = NO; _directoryLoading = NO; _directoryFailed = NO;
}
- (BOOL)isClosed { return _stream.closed; }
- (BOOL)start {
    if (!NSThread.isMainThread || _descriptor || _stream.closed) return NO;
    CFFileDescriptorContext context = {0, (__bridge void *)self, NULL, NULL, NULL};
    _descriptor = CFFileDescriptorCreate(NULL, _stream.socketDescriptor, false, controlReady, &context);
    if (!_descriptor) return NO;
    _source = CFFileDescriptorCreateRunLoopSource(NULL, _descriptor, 0);
    if (!_source) { [self close]; return NO; }
    CFRunLoopAddSource(CFRunLoopGetMain(), _source, kCFRunLoopDefaultMode);
    CFFileDescriptorEnableCallBacks(_descriptor, kCFFileDescriptorReadCallBack);
    _opened = NSProcessInfo.processInfo.systemUptime;
    __weak WEALCaptureSession *weakSelf = self;
    _watchdog = [NSTimer scheduledTimerWithTimeInterval:0.25 repeats:YES block:^(NSTimer *) {
        WEALCaptureSession *owner = weakSelf;
        if (!owner) return;
        @synchronized (owner) {
            [owner->_media expire];
            [owner->_history expire];
            [owner->_intervalHistory expire];
            if (owner->_directoryScope && NSProcessInfo.processInfo.systemUptime > owner->_directoryExpires) [owner clearDirectory];
            if (owner->_stream.closed || (!owner->_authenticated && NSProcessInfo.processInfo.systemUptime - owner->_opened > 5))
                [owner close];
        }
    }];
    return YES;
}
- (void)close {
    @synchronized (self) {
        [_sendGate clearQuoteOriginals];
        [_media close]; _media = nil;
        [_history close]; _history = nil;
        [_intervalHistory close]; _intervalHistory = nil;
        [self clearDirectory];
        _scope = nil; _chats = nil; _subscription = nil; _key = nil; _permissions = nil;
        [_stream close];
        [_watchdog invalidate]; _watchdog = nil;
        if (_descriptor) { CFFileDescriptorInvalidate(_descriptor); CFRelease(_descriptor); _descriptor = nullptr; }
        if (_source) {
            CFRunLoopRemoveSource(CFRunLoopGetMain(), _source, kCFRunLoopDefaultMode);
            CFRelease(_source); _source = nullptr;
        }
    }
}
// A JSON round trip freezes nested values supplied by the native login source.
- (NSDictionary *)currentScope {
    NSDictionary *candidate = _snapshot();
    if (![candidate isKindOfClass:NSDictionary.class] ||
        !weal::person(weal::identifierBytes(candidate[@"self_id"])) ||
        ![candidate[@"login_session_id"] isKindOfClass:NSString.class] ||
        ![[NSUUID alloc] initWithUUIDString:candidate[@"login_session_id"]] ||
        ![candidate[@"desktop_instance"] isEqual:_instance]) return nil;
    NSDictionary *scope = @{@"self_id":candidate[@"self_id"], @"login_session_id":candidate[@"login_session_id"], @"desktop_instance":_instance};
    NSData *data = [NSJSONSerialization dataWithJSONObject:scope options:0 error:nullptr];
    return [NSJSONSerialization JSONObjectWithData:data options:0 error:nullptr];
}
- (void)loginEndedForScope:(NSDictionary *)scope {
    @synchronized (self) {
        [self clearDirectory];
        if (!_scope || ![_scope isEqual:scope]) return;
        NSDictionary *old = _scope;
        [_sendGate clearQuoteOriginals];
        [_media close]; _media = nil;
        [_history close]; _history = nil;
        [_intervalHistory close]; _intervalHistory = nil;
        _scope = nil; _chats = nil; _subscription = nil; _permissions = nil;
        [_stream enqueueControl:@{@"state":@"login_ended", @"scope":old}];
    }
}
- (NSDictionary *)checkedScope {
    NSDictionary *scope = [self currentScope];
    if (_directoryScope && ![_directoryScope isEqual:scope]) [self clearDirectory];
    if (scope && _scope && ![scope isEqual:_scope]) [self loginEndedForScope:_scope];
    return scope;
}
- (NSDictionary *)contactPage:(NSDictionary *)args scope:(NSDictionary *)scope {
    if (_scope || ![args[@"scope"] isEqual:scope]) return nil;
    if (!args[@"cursor"]) {
        [self clearDirectory];
        _directoryScope = scope; _directoryExpires = NSProcessInfo.processInfo.systemUptime + 60;
        if (wealNativeContactQueryAvailable()) {
            _directoryCursor = NSUUID.UUID.UUIDString; _directoryLoading = YES;
            NSString *cursor = _directoryCursor;
            __weak WEALCaptureSession *weakSelf = self;
            BOOL accepted = wealReadNativeContactDirectory(scope, ^(id result, NSString *error) {
                WEALCaptureSession *owner = weakSelf;
                if (!owner || ![owner->_directoryCursor isEqual:cursor] || ![owner->_directoryScope isEqual:scope] ||
                    owner->_scope || ![scope isEqual:[owner currentScope]]) return;
                owner->_directoryLoading = NO;
                if (error || ![result[@"scope"] isEqual:scope] || ![result[@"entries"] isKindOfClass:NSArray.class] ||
                    [result[@"entries"] count] > 20000 || ![result[@"source"] isEqual:@"native_local_database"] ||
                    ![result[@"complete"] isEqual:@YES]) { owner->_directoryFailed = YES; return; }
                owner->_directory = result[@"entries"]; owner->_directorySource = @"native_local_database";
                owner->_directoryComplete = YES;
            });
            if (!accepted) { [self clearDirectory]; return nil; }
        } else {
            NSDictionary *snapshot = wealNativeContacts ? wealNativeContacts(scope) : nil;
            if (![snapshot[@"scope"] isEqual:scope] || ![snapshot[@"entries"] isKindOfClass:NSArray.class] ||
                [snapshot[@"entries"] count] > 20000 || ![snapshot[@"source"] isEqual:@"loaded_cache"] ||
                ![snapshot[@"complete"] isEqual:@NO] || ![scope isEqual:[self currentScope]]) {
                [self clearDirectory]; return nil;
            }
            _directory = snapshot[@"entries"]; _directorySource = @"loaded_cache";
        }
    } else if (![args[@"cursor"] isEqual:_directoryCursor] || ![scope isEqual:_directoryScope] ||
               NSProcessInfo.processInfo.systemUptime > _directoryExpires) {
        [self clearDirectory]; return nil;
    }
    if (_directoryFailed) { [self clearDirectory]; return nil; }
    if (_directoryLoading) return @{@"scope":scope, @"pending":_directoryCursor};
    if (!_directory) return nil;
    NSUInteger count = MIN(NSUInteger{128}, _directory.count - _directoryOffset);
    NSDictionary *answer = nil;
    NSString *next = nil;
    // Labels make rows variable-sized. Keep the actual serialized page below
    // 192 KiB, leaving space for both IPC envelopes within their 256 KiB cap.
    // Never truncate strings or skip rows just to fit a fixed row count.
    for (;;) {
        NSArray *page = [_directory subarrayWithRange:NSMakeRange(_directoryOffset, count)];
        next = _directoryOffset + count < _directory.count ? NSUUID.UUID.UUIDString : nil;
        answer = @{@"scope":scope, @"source":_directorySource, @"complete":@(_directoryComplete),
            @"entries":page, @"next":next ?: NSNull.null};
        NSData *serialized = [NSJSONSerialization dataWithJSONObject:answer options:0 error:nullptr];
        if (serialized.length && serialized.length <= 192 * 1024) break;
        if (count <= 1) { [self clearDirectory]; return nil; }
        count /= 2;
    }
    _directoryOffset += count;
    _directoryCursor = next;
    if (!_directoryCursor) [self clearDirectory];
    return answer;
}
- (BOOL)readCommand {
    NSData *bytes = nil;
    WEALCaptureRead result = [_stream readPacket:&bytes];
    if (result != WEALCaptureReadPacket) return result == WEALCaptureReadWaiting;
    NSDictionary *request = [NSJSONSerialization JSONObjectWithData:bytes options:0 error:nullptr];
    if (![request isKindOfClass:NSDictionary.class]) return NO;
    NSString *qid = request[@"id"], *op = request[@"op"];
    NSDictionary *args = request[@"args"];
    if (![qid isKindOfClass:NSString.class] || qid.length != 36 || ![[NSUUID alloc] initWithUUIDString:qid] ||
        ![op isKindOfClass:NSString.class] || ![args isKindOfClass:NSDictionary.class]) return NO;
    @synchronized (self) {
        if (!_authenticated) {
            if (![op isEqual:@"hello"] || ![args[@"protocol"] isEqual:@1] || !sameKey(_key, args[@"bootstrap_key"])) return NO;
            _authenticated = YES; _key = nil;
            return [_stream enqueueControl:@{@"id":qid, @"data":@{@"protocol":@1, @"desktop_instance":_instance}}];
        }
        NSDictionary *current = [self checkedScope];
        NSDictionary *answer = nil;
        if ([op isEqual:@"get_status"]) answer = @{@"online":@(current != nil)};
        else if ([op isEqual:@"get_login_info"] && current) {
            NSDictionary *sending = [_sendGate capabilities];
            BOOL images = wealNativeImageDownloadBase && wealNativeImageDownloadBase() != 0;
            BOOL videos = wealNativeVideoDownloadBase && wealNativeVideoDownloadBase() != 0;
            BOOL files = wealNativeFileDownloadBase && wealNativeFileDownloadBase() != 0;
            BOOL emoticons = wealNativeEmoticonBase() && (wealPublicEmoticonRuntimeAvailable() || wealNativeEmoticonCacheAvailable());
            BOOL voices = wealNetworkInlineVoiceBase && wealNetworkInlineVoiceBase() != 0;
            NSMutableArray *kinds = [NSMutableArray new];
            if (images) [kinds addObject:@"image"];
            if (videos) [kinds addObject:@"video"];
            if (files) [kinds addObject:@"file"];
            if (emoticons) [kinds addObject:@"emoticon"];
            if (voices) [kinds addObject:@"voice"];
            answer = @{@"user_id":current[@"self_id"], @"weal":@{@"version":@1, @"desktop_instance":_instance,
                @"login_session_id":current[@"login_session_id"], @"scoped_text":sending[@"scoped_text"] ?: @NO,
                @"native_quote":sending[@"native_quote"] ?: @NO, @"send_receipts":sending[@"send_receipts"] ?: @NO,
                @"private_quote_cards":sending[@"private_quote_cards"] ?: @NO,
                @"history_replay_v1":@(wealNativeMessageStoreAvailable()),
                @"history_interval_v1":@(wealNativeHistoryIntervalAvailable()),
                @"sent_text_v1":@(wealNativeSentTextAvailable()),
                @"sent_messages_v1":@(wealNetworkOwnSentMessagesAvailable()),
                @"read_attachments":@(kinds.count > 0), @"attachment_kinds":[kinds copy],
                @"quote_media_kinds":wealQuoteMediaSubset(sending[@"quote_media_kinds"], kinds)}};
        } else if ([op isEqual:@"get_contacts"] && current && !_scope) {
            answer = [self contactPage:args scope:current];
        } else if ([op isEqual:@"subscribe"] && current && !_scope && [args[@"scope"] isEqual:current]) {
            NSArray *chats = args[@"conversations"];
            BOOL valid = [chats isKindOfClass:NSArray.class] && chats.count <= 512;
            NSDictionary *permissions = args[@"permissions"] ?: @{@"text":@NO, @"quote":@NO};
            valid = valid && [permissions isKindOfClass:NSDictionary.class];
            id accountWide = permissions[@"account_scope"] ?: @NO;
            valid = valid && CFGetTypeID((__bridge CFTypeRef)accountWide) == CFBooleanGetTypeID() &&
                (chats.count > 0 || [accountWide isEqual:@YES]);
            if (valid) for (NSString *kind in @[@"text", @"quote"]) {
                id value = permissions[kind];
                if (!value || CFGetTypeID((__bridge CFTypeRef)value) != CFBooleanGetTypeID()) valid = NO;
            }
            id recover = permissions[@"recover_history"] ?: @NO;
            valid = valid && CFGetTypeID((__bridge CFTypeRef)recover) == CFBooleanGetTypeID() &&
                (![recover boolValue] || wealNativeMessageStoreAvailable());
            id recoverMessages = permissions[@"recover_messages"] ?: @NO;
            valid = valid && CFGetTypeID((__bridge CFTypeRef)recoverMessages) == CFBooleanGetTypeID() &&
                (![recoverMessages boolValue] || wealNativeHistoryIntervalAvailable());
            id syncSent = permissions[@"sync_sent_text"] ?: @NO;
            valid = valid && CFGetTypeID((__bridge CFTypeRef)syncSent) == CFBooleanGetTypeID() &&
                (![syncSent boolValue] || wealNativeSentTextAvailable());
            id syncMessages = permissions[@"sync_sent_messages"] ?: @NO;
            valid = valid && CFGetTypeID((__bridge CFTypeRef)syncMessages) == CFBooleanGetTypeID() &&
                (![syncMessages boolValue] || wealNetworkOwnSentMessagesAvailable());
            NSArray *attachmentKinds = valid ? (permissions[@"attachment_kinds"] ?: @[]) : @[];
            NSArray *quoteMediaKinds = valid ? (permissions[@"quote_media_kinds"] ?: @[]) : @[];
            valid = valid && [attachmentKinds isKindOfClass:NSArray.class] && attachmentKinds.count <= 5;
            if (valid) for (id kind in attachmentKinds)
                if (![@[@"image", @"voice", @"video", @"emoticon", @"file"] containsObject:kind]) valid = NO;
            valid = valid && [quoteMediaKinds isKindOfClass:NSArray.class] && quoteMediaKinds.count <= 5 &&
                (!quoteMediaKinds.count || ([permissions[@"quote"] boolValue] &&
                 [quoteMediaKinds isEqual:wealQuoteMediaSubset(quoteMediaKinds, attachmentKinds)] &&
                 [quoteMediaKinds isEqual:wealQuoteMediaSubset(quoteMediaKinds, [_sendGate capabilities][@"quote_media_kinds"])]));
            if (valid) for (id chat in chats) {
                auto identifier = weal::identifierBytes(chat);
                if ((!weal::person(identifier) && !weal::room(identifier)) || [chat isEqual:current[@"self_id"]]) { valid = NO; break; }
            }
            // No event can overtake this acknowledgement: callbacks share the
            // lock and both packet types use the transport's serial writer.
            if (valid && [current isEqual:[self currentScope]]) {
                NSString *subscription = NSUUID.UUID.UUIDString;
                if (![_stream enqueueControl:@{@"id":qid, @"data":@{@"scope":current, @"subscription_id":subscription}}]) return NO;
                _scope = current; _chats = [NSMutableSet setWithArray:chats]; _accountWide = [accountWide isEqual:@YES]; _subscription = subscription;
                [self clearDirectory];
                [_sendGate clearQuoteOriginals];
                _permissions = @{@"text":permissions[@"text"], @"quote":permissions[@"quote"], @"recover_history":recover,
                    @"recover_messages":recoverMessages,
                    @"sync_sent_text":syncSent, @"sync_sent_messages":syncMessages,
                    @"attachment_kinds":[attachmentKinds copy], @"quote_media_kinds":[quoteMediaKinds copy]};
                __weak WEALCaptureSession *weakSelf = self;
                NSDictionary *capturedScope = current;
                _media = [[WEALCaptureMedia alloc] initWithScope:current kinds:attachmentKinds authorize:^BOOL {
                    WEALCaptureSession *owner = weakSelf;
                    if (!owner) return NO;
                    @synchronized (owner) {
                        return !owner->_stream.closed && [capturedScope isEqual:owner->_scope] &&
                            [subscription isEqual:owner->_subscription] && [capturedScope isEqual:[owner currentScope]] &&
                            [owner->_permissions[@"attachment_kinds"] count] > 0;
                    }
                }];
                if ([recover boolValue]) _history = [[WEALCaptureHistory alloc] initWithScope:current conversations:_chats
                    authorize:^BOOL {
                        WEALCaptureSession *owner = weakSelf;
                        return owner && !owner->_stream.closed && [capturedScope isEqual:owner->_scope] &&
                            [subscription isEqual:owner->_subscription] && [capturedScope isEqual:[owner currentScope]] &&
                            [owner->_permissions[@"recover_history"] boolValue];
                    } reader:^BOOL(NSDictionary *scope, NSString *chat, uint64_t anchor, WEALNativeAccountJobCompletion completion) {
                        return wealReadNativeHistoryPage(scope, chat, anchor, 0, 100, completion);
                    }];
                if ([recoverMessages boolValue]) _intervalHistory = [[WEALCaptureHistoryInterval alloc]
                    initWithScope:current conversations:_chats authorize:^BOOL {
                        WEALCaptureSession *owner = weakSelf;
                        return owner && !owner->_stream.closed && [capturedScope isEqual:owner->_scope] &&
                            [subscription isEqual:owner->_subscription] && [capturedScope isEqual:[owner currentScope]] &&
                            [owner->_permissions[@"recover_messages"] boolValue] && wealNativeHistoryIntervalAvailable();
                    } reader:^BOOL(NSDictionary *scope, NSString *chat, uint32_t from, uint32_t to,
                                  uint32_t limit, NSDictionary *cursor, WEALNativeAccountJobCompletion completion) {
                        return wealReadNativeHistoryIntervalPage(scope, chat, from, to, limit, cursor, completion);
                    }];
                return YES;
            }
        } else if ([op isEqual:@"unsubscribe"] && _scope && [args[@"scope"] isEqual:_scope] &&
                   [args[@"subscription_id"] isEqual:_subscription]) {
            [_sendGate clearQuoteOriginals];
            [_media close]; _media = nil;
            [_history close]; _history = nil;
            [_intervalHistory close]; _intervalHistory = nil;
            _scope = nil; _chats = nil; _subscription = nil; _permissions = nil;
            answer = @{@"unsubscribed":@YES};
        } else if (_scope && [_scope isEqual:current] && [args[@"scope"] isEqual:_scope] &&
                   [args[@"subscription_id"] isEqual:_subscription]) {
            NSDictionary *command = args[@"command"];
            if ([command isKindOfClass:NSDictionary.class]) {
                if ([@[@"media_begin", @"media_poll", @"media_chunk", @"media_cancel"] containsObject:op] &&
                    [_permissions[@"attachment_kinds"] count] > 0)
                    answer = [_media command:op arguments:command];
                else if ([@[@"history_begin", @"history_poll", @"history_cancel"] containsObject:op] &&
                         [_permissions[@"recover_history"] boolValue]) answer = [_history command:op arguments:command];
                else if ([@[@"interval_begin", @"interval_poll", @"interval_cancel"] containsObject:op] &&
                         [_permissions[@"recover_messages"] boolValue]) answer = [_intervalHistory command:op arguments:command];
                else if ([op isEqual:@"receipt"] && ([_permissions[@"text"] boolValue] || [_permissions[@"quote"] boolValue]))
                    answer = [_sendGate receipt:command scope:_scope conversations:_chats];
                else if (([op isEqual:@"text"] || [op isEqual:@"quote"]) &&
                         (!command[@"quoted_card_subtype"] || [op isEqual:@"quote"]) &&
                         (!command[@"quoted_media_kind"] || ([op isEqual:@"quote"] &&
                          [_permissions[@"quote_media_kinds"] containsObject:command[@"quoted_media_kind"]])) &&
                         [_permissions[op] boolValue] && [_chats containsObject:command[@"conversation_id"] ?: NSNull.null])
                    answer = [_sendGate submit:command scope:_scope quote:[op isEqual:@"quote"]];
            }
        }
        return [_stream enqueueControl:answer ? @{@"id":qid, @"data":answer} : @{@"id":qid, @"error":@YES}];
    }
}
- (BOOL)receiveNativeAttachment:(const WEALNativeAttachment &)original header:(NSDictionary *)header {
    return [self receiveNativeAttachment:original header:header quote:nil];
}
- (BOOL)receiveNativeAttachment:(const WEALNativeAttachment &)original header:(NSDictionary *)header quote:(NSDictionary *)quote {
    @synchronized (self) {
        NSString *kind = original.nativeType == 34 ? @"voice" : (original.nativeType == 47 || original.convertedEmoticon) ? @"emoticon" : original.nativeType == 3 ? @"image" :
            (original.nativeType == 43 ? @"video" : (original.nativeType == 49 ? @"file" : nil));
        BOOL validFields = original.nativeType == 34 ? wealNativeVoiceOriginalValid(original) : [kind isEqual:@"emoticon"] ?
            (wealPublicEmoticonOriginalValid(original) || wealCachedEmoticonOriginalValid(original)) :
            (!original.fileID.empty() && original.fileID.size() <= 65536 && !original.aesKey.empty() && original.aesKey.size() <= 256 &&
             original.expectedBytes && original.expectedBytes <= 64 * 1024 * 1024 && !original.publicURL && !original.publicMD5);
        if (!_authenticated || !_subscription || !_media || _stream.closed ||
            ![_scope isEqual:original.scope] || ![_scope isEqual:[self checkedScope]] ||
            !original.conversation || ![_chats containsObject:original.conversation] || !kind ||
            ![header[@"native_type"] isEqual:@(original.nativeType)] ||
            !validFields ||
            !wealMediaKindsAllow(_permissions[@"attachment_kinds"], kind, original.fileName)) return NO;
        NSDictionary *event = wealMediaEvent(header, _scope);
        if (![event[@"target_id"] isEqual:original.conversation] || ![event[@"sender_wxid"] isEqual:original.sender] ||
            ![event[@"message_id"] isEqual:original.serverID] ||
            ([kind isEqual:@"file"] && ![header[@"file_name"] isEqual:original.fileName])) return NO;
        if (![_permissions[@"quote"] boolValue] ||
            ![_permissions[@"quote_media_kinds"] containsObject:kind]) quote = nil;
        if (!NSThread.isMainThread) {
            if (_pendingMediaAdmissions >= 128) return NO;
            _pendingMediaAdmissions++;
            WEALNativeAttachment copied = original;
            copied.scope = _scope; copied.conversation = [original.conversation copy];
            copied.sender = [original.sender copy]; copied.serverID = [original.serverID copy];
            copied.fileName = [original.fileName copy];
            copied.publicURL = [original.publicURL copy]; copied.publicMD5 = [original.publicMD5 copy];
            copied.inlineAudio = [original.inlineAudio copy];
            NSMutableDictionary *copiedHeader = [event mutableCopy];
            for (NSString *name in @[@"message_id", @"time", @"from_wxid", @"to_wxid", @"sender_wxid"])
                copiedHeader[name] = [event[name] copy];
            [copiedHeader addEntriesFromDictionary:_scope]; copiedHeader[@"native_type"] = @(original.nativeType);
            NSDictionary *copiedQuote = [quote copy];
            NSString *subscription = _subscription;
            dispatch_async(dispatch_get_main_queue(), ^{
                @synchronized (self) {
                    self->_pendingMediaAdmissions--;
                    if ([subscription isEqual:self->_subscription]) [self receiveNativeAttachment:copied header:copiedHeader quote:copiedQuote];
                }
            });
            return YES;
        }
        if (![_media remember:original header:header]) return NO;
        NSMutableDictionary *publicHeader = [event mutableCopy];
        [publicHeader addEntriesFromDictionary:_scope];
        publicHeader[@"subscription_id"] = _subscription;
        publicHeader[@"native_type"] = @(original.nativeType);
        publicHeader[@"weal_capture_media"] = @YES;
        if (![_stream enqueueEvent:[NSJSONSerialization dataWithJSONObject:publicHeader options:0 error:nullptr]]) return NO;
        // Keep any authorized quote body in the bounded store. Other media
        // supply routing IDs only so a scoped text response remains possible.
        [_sendGate rememberIncoming:publicHeader scope:_scope original:quote];
        return YES;
    }
}
- (BOOL)admitConversation:(NSString *)chat {
    if (![chat isKindOfClass:NSString.class] || [chat isEqual:_scope[@"self_id"]]) return NO;
    auto identifier = weal::identifierBytes(chat);
    if (!weal::person(identifier) && !weal::room(identifier)) return NO;
    if (!_accountWide) return [_chats containsObject:chat];
    // Keep observed routes for receipts and explicitly requested history only.
    [_chats addObject:chat];
    return YES;
}
- (BOOL)receiveSentMessage:(void *)message image:(uintptr_t)image reader:(weal_read_bytes)reader {
    return [self receiveSentText:message image:image mode:2 reader:reader];
}
- (BOOL)receiveSentText:(void *)message image:(uintptr_t)image mode:(int)mode reader:(weal_read_bytes)reader {
    return [self receiveOwnSentRecord:message image:image mode:mode allTypes:NO reader:reader];
}
- (BOOL)receiveOwnSentRecord:(void *)message image:(uintptr_t)image mode:(int)mode allTypes:(BOOL)allTypes reader:(weal_read_bytes)reader {
    @synchronized (self) {
        NSDictionary *scope = _scope;
        BOOL allowed = allTypes ? [_permissions[@"sync_sent_messages"] boolValue] :
            ([_permissions[@"sync_sent_text"] boolValue] || [_permissions[@"sync_sent_messages"] boolValue]);
        if (!_authenticated || !scope || !_subscription || _stream.closed || !reader ||
            !allowed || ![scope isEqual:[self checkedScope]]) return NO;
        const auto *layout = wealNetworkReceiveLayout(image);
        if (!layout) return NO;
        NSString *account = scope[@"self_id"];
        weal_receive_request request = {1, sizeof(request), "arm64", layout->sliceHash, layout->build, 0,
            image, reinterpret_cast<uint64_t>(message), static_cast<uint32_t>(mode),
            static_cast<uint64_t>(NSDate.date.timeIntervalSince1970), account.UTF8String, reader, nullptr};
        std::array<char, 100000> output;
        size_t size = 0;
        auto allow = [](void *context, const char *chat) { return [(__bridge WEALCaptureSession *)context admitConversation:@(chat)] ? 1 : 0; };
        auto decode = allTypes ? weal_mac_receive_sent_message_matching : weal_mac_receive_sent_text_matching;
        if (decode(&request, allow, (__bridge void *)self,
            output.data(), output.size(), &size) != WEAL_RECEIVE_OK || ![scope isEqual:[self checkedScope]]) return NO;
        NSMutableDictionary *event = [[NSJSONSerialization JSONObjectWithData:
            [NSData dataWithBytes:output.data() length:size] options:0 error:nullptr] mutableCopy];
        if (!event) return NO;
        [event addEntriesFromDictionary:scope]; event[@"subscription_id"] = _subscription;
        return [_stream enqueueEvent:[NSJSONSerialization dataWithJSONObject:event options:0 error:nullptr]];
    }
}
- (BOOL)receiveMessage:(void *)message image:(uintptr_t)image mode:(int)mode reader:(weal_read_bytes)reader {
    @synchronized (self) {
        NSDictionary *scope = _scope;
        if (!_authenticated || !scope || !_subscription || _stream.closed || mode != 1 || !reader ||
            ![scope isEqual:[self checkedScope]]) return NO;
        if ([_permissions[@"sync_sent_messages"] boolValue]) {
            if ([self receiveOwnSentRecord:message image:image mode:1 allTypes:YES reader:reader]) return YES;
        } else if ([_permissions[@"sync_sent_text"] boolValue] && [self receiveSentText:message image:image mode:1 reader:reader]) return YES;
        const auto *layout = wealNetworkReceiveLayout(image);
        if (!layout) return NO;
        NSString *account = scope[@"self_id"];
        weal_receive_request request = {1, sizeof(request), "arm64",
            layout->sliceHash, layout->build, 0,
            image, reinterpret_cast<uint64_t>(message), static_cast<uint32_t>(mode),
            static_cast<uint64_t>(NSDate.date.timeIntervalSince1970), account.UTF8String, reader, nullptr};
        std::array<char, 262144> output;
        size_t size = 0;
        auto allow = [](void *context, const char *chat) { return [(__bridge WEALCaptureSession *)context admitConversation:@(chat)] ? 1 : 0; };
        BOOL retainOriginal = [_permissions[@"quote"] boolValue];
        auto mediaReference = [&](uint32_t type, NSDictionary *header) -> NSDictionary * {
            NSString *kind = wealQuoteMediaKind(type);
            if (!retainOriginal || ![_permissions[@"quote_media_kinds"] containsObject:kind] ||
                !wealMediaKindsAllow(_permissions[@"attachment_kinds"], kind, header[@"file_name"])) return nil;
            size_t length = 0;
            int status = weal_mac_receive_quote_reference_matching(&request, allow, (__bridge void *)self,
                type, output.data(), output.size(), &length);
            if (status != WEAL_RECEIVE_OK || ![scope isEqual:[self checkedScope]]) return nil;
            NSMutableDictionary *reference = [[NSJSONSerialization JSONObjectWithData:
                [NSData dataWithBytes:output.data() length:length] options:0 error:nullptr] mutableCopy];
            if (type == 49 && header[@"file_name"]) reference[@"file_name"] = header[@"file_name"];
            return reference;
        };
        int decoded = weal_mac_receive_capture_matching(&request, allow, (__bridge void *)self, retainOriginal ? 1 : 0,
            output.data(), output.size(), &size);
        if (decoded == WEAL_RECEIVE_IGNORED) {
            if ([_permissions[@"attachment_kinds"] containsObject:@"voice"] && wealNetworkInlineVoiceBase &&
                wealNetworkInlineVoiceBase() == image) {
                std::vector<uint8_t> audio(262144);
                size_t audioLength = 0;
                int status = weal_mac_receive_voice_original_matching(&request, allow, (__bridge void *)self,
                    output.data(), output.size(), &size, audio.data(), audio.size(), &audioLength);
                if (status == WEAL_RECEIVE_OK) {
                    if (![scope isEqual:[self checkedScope]]) return NO;
                    NSMutableDictionary *privateEvent = [[NSJSONSerialization JSONObjectWithData:
                        [NSData dataWithBytes:output.data() length:size] options:0 error:nullptr] mutableCopy];
                    if (![privateEvent isKindOfClass:NSDictionary.class]) return NO;
                    [privateEvent addEntriesFromDictionary:scope];
                    WEALNativeAttachment original;
                    if (!wealNativeVoiceAttachment(privateEvent, [NSData dataWithBytes:audio.data() length:audioLength], scope, image, original)) return NO;
                    [privateEvent removeObjectForKey:@"weal_native_voice"];
                    return [self receiveNativeAttachment:original header:privateEvent quote:mediaReference(34, privateEvent)];
                }
                if (status != WEAL_RECEIVE_IGNORED) return NO;
            }
            for (uint32_t type : {3u, 43u, 47u}) {
                BOOL video = type == 43, emoticon = type == 47;
                NSString *kind = emoticon ? @"emoticon" : video ? @"video" : @"image";
                uintptr_t ready = emoticon ? wealNativeEmoticonBase() : video ? (wealNativeVideoDownloadBase ? wealNativeVideoDownloadBase() : 0) :
                    (wealNativeImageDownloadBase ? wealNativeImageDownloadBase() : 0);
                if (![_permissions[@"attachment_kinds"] containsObject:kind] || !ready || ready != image) continue;
                auto decodeMedia = emoticon ? weal_mac_receive_emoticon_original_matching :
                    video ? weal_mac_receive_video_original_matching : weal_mac_receive_image_original_matching;
                int status = decodeMedia(&request, allow, (__bridge void *)self, output.data(), output.size(), &size);
                if (status == WEAL_RECEIVE_IGNORED) continue;
                if (status != WEAL_RECEIVE_OK || ![scope isEqual:[self checkedScope]]) return NO;
                NSDictionary *privateEvent = [NSJSONSerialization JSONObjectWithData:
                    [NSData dataWithBytes:output.data() length:size] options:0 error:nullptr];
                if (![privateEvent isKindOfClass:NSDictionary.class]) return NO;
                NSMutableDictionary *scopedMedia = [privateEvent mutableCopy];
                [scopedMedia addEntriesFromDictionary:scope];
                WEALNativeAttachment original;
                BOOL mapped = emoticon ? wealNativeEmoticonAttachment(scopedMedia, scope, image, original) :
                    video ? wealNativeVideoAttachment(scopedMedia, scope, image, original) :
                    wealNativeImageAttachment(scopedMedia, scope, image, original);
                if (!mapped) return NO;
                // Only the sanitized header and copied fields survive. Never
                // retain the raw Message or publish the credential dictionary.
                [scopedMedia removeObjectForKey:@"weal_native_attachment"];
                return [self receiveNativeAttachment:original header:scopedMedia quote:mediaReference(type, scopedMedia)];
            }
            if ([_permissions[@"attachment_kinds"] containsObject:@"emoticon"] && wealNativeEmoticonCacheAvailable()) {
                int status = weal_mac_receive_app_emoticon_original_matching(&request, allow, (__bridge void *)self,
                    output.data(), output.size(), &size);
                if (status == WEAL_RECEIVE_OK && [scope isEqual:[self checkedScope]]) {
                    NSMutableDictionary *header = [[NSJSONSerialization JSONObjectWithData:
                        [NSData dataWithBytes:output.data() length:size] options:0 error:nullptr] mutableCopy];
                    if (!header) return NO;
                    [header addEntriesFromDictionary:scope];
                    WEALNativeAttachment original;
                    if (!wealNativeEmoticonAttachment(header, scope, image, original)) return NO;
                    [header removeObjectForKey:@"weal_native_attachment"];
                    return [self receiveNativeAttachment:original header:header];
                }
            }
            return NO;
        }
        if (decoded != WEAL_RECEIVE_OK || ![scope isEqual:[self checkedScope]]) return NO;
        NSData *data = [NSData dataWithBytes:output.data() length:size];
        NSMutableDictionary *event = [[NSJSONSerialization JSONObjectWithData:data options:0 error:nullptr] mutableCopy];
        if (!event) return NO;
        NSDictionary *original = retainOriginal ? event[@"weal_native_original"] : nil;
        [event removeObjectForKey:@"weal_native_original"];
        event[@"post_type"] = @"message";
        [event addEntriesFromDictionary:scope];
        event[@"subscription_id"] = _subscription;
        // File cards already pass the text/card decoder. Promote a supported
        // file to a media header once; do not emit both card and media events.
        // Unsupported formats/transports retain the existing filename card.
        if ([event[@"message"][0][@"type"] isEqual:@"weal_file_card"] &&
            [_permissions[@"attachment_kinds"] containsObject:@"file"] &&
            wealNativeFileDownloadBase && wealNativeFileDownloadBase() == image) {
            NSString *name = event[@"message"][0][@"data"][@"title"];
            BOOL retainFile = retainOriginal && [_permissions[@"quote_media_kinds"] containsObject:@"file"] &&
                wealMediaKindsAllow(_permissions[@"attachment_kinds"], @"file", name);
            int status = weal_mac_receive_capture_file_matching(&request, allow, (__bridge void *)self,
                retainFile ? name.UTF8String : nullptr, output.data(), output.size(), &size);
            if (![scope isEqual:[self checkedScope]]) return NO;
            if (status == WEAL_RECEIVE_OK) {
                NSDictionary *privateEvent = [NSJSONSerialization JSONObjectWithData:
                    [NSData dataWithBytes:output.data() length:size] options:0 error:nullptr];
                if ([privateEvent isKindOfClass:NSDictionary.class]) {
                    NSMutableDictionary *scopedMedia = [privateEvent mutableCopy];
                    [scopedMedia addEntriesFromDictionary:scope];
                    WEALNativeAttachment attachment;
                    if (wealNativeFileAttachment(scopedMedia, scope, image, attachment)) {
                        NSDictionary *fileOriginal = retainFile ? scopedMedia[@"weal_native_original"] : nil;
                        if (!std::strcmp(layout->build, "270645")) fileOriginal = mediaReference(49, scopedMedia);
                        [scopedMedia removeObjectForKey:@"weal_native_original"];
                        [scopedMedia removeObjectForKey:@"weal_native_attachment"];
                        if ([self receiveNativeAttachment:attachment header:scopedMedia quote:fileOriginal]) return YES;
                    }
                }
            }
        }
        NSData *scoped = [NSJSONSerialization dataWithJSONObject:event options:0 error:nullptr];
        if (![_stream enqueueEvent:scoped]) return NO;
        [_sendGate rememberIncoming:event scope:scope original:original];
        return YES;
    }
}
@end
