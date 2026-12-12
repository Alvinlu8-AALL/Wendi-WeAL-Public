#import "captured-source.h"
#import "capture-scope.h"
#import "media.h"
#import "../capture/event_stream.h"
#include "../identifiers.h"

@interface WEALCapturedMediaRead : NSObject
@property(nonatomic, copy) NSString *token;
@property(nonatomic, copy) NSDictionary *scope, *request, *header, *descriptor;
@property(nonatomic, strong) NSMutableData *bytes;
@property(nonatomic, strong) NSTimer *timer;
@property(nonatomic, copy) void (^completion)(NSDictionary *);
@property(nonatomic) NSTimeInterval deadline;
@property(nonatomic) NSUInteger reserved;
@end
@implementation WEALCapturedMediaRead
@end

@interface WEALCapturedHistoryRead : NSObject
@property(nonatomic, copy) NSString *token, *subscription;
@property(nonatomic, copy) NSDictionary *scope;
@property(nonatomic, strong) NSTimer *timer;
@property(nonatomic, copy) void (^completion)(NSDictionary *);
@property(nonatomic) NSTimeInterval deadline;
@property(nonatomic) BOOL interval;
@end
@implementation WEALCapturedHistoryRead
@end

static BOOL mediaInteger(id value, NSUInteger limit, BOOL allowZero = NO) {
    return [value isKindOfClass:NSNumber.class] && CFGetTypeID((__bridge CFTypeRef)value) != CFBooleanGetTypeID() &&
        !CFNumberIsFloatType((__bridge CFNumberRef)value) && [value compare:@(allowZero ? 0 : 1)] != NSOrderedAscending &&
        [value compare:@(limit)] != NSOrderedDescending;
}

@interface WEALCapturedSource : NSObject <WEALPersonalSource>
- (instancetype)initWithSocket:(int)socket target:(WEALDesktopTarget *)target key:(NSString *)key chats:(NSArray *)chats;
- (void)readAvailable;
- (BOOL)allowsConversation:(NSString *)chat;
- (void)drainEvents;
@end

@implementation WEALCapturedSource {
    WEALCapturedEventStream *_channel;
    WEALDesktopTarget *_target;
    NSArray<NSString *> *_chats;
    NSDictionary *_scope;
    NSString *_subscription;
    id<WEALPersonalEvents> _events;
    dispatch_source_t _reader;
    NSCondition *_condition;
    NSMutableArray<NSData *> *_packets;
    NSUInteger _pendingBytes;
    BOOL _inputClosed, _drainScheduled;
    BOOL _syncSentText, _syncSentMessages, _accountWide;
    NSMutableDictionary<NSString *, WEALCapturedMediaRead *> *_mediaReads;
    NSUInteger _mediaReserved;
    NSArray *_mediaKinds;
    WEALCapturedHistoryRead *_historyRead, *_intervalRead, *_directoryRead;
    BOOL _allowHistoryInterval;
}
- (instancetype)initWithSocket:(int)socket target:(WEALDesktopTarget *)target key:(NSString *)key chats:(NSArray *)chats {
    if (!(self = [super init])) return nil;
    if (!NSThread.isMainThread || ![target isCurrent] || ![chats isKindOfClass:NSArray.class] || chats.count > 512 ||
        ![key isKindOfClass:NSString.class] || key.length != 64) return nil;
    for (id chat in chats) {
        auto identifier = weal::identifierBytes(chat);
        if (!weal::person(identifier) && !weal::room(identifier)) return nil;
    }
    _target = target;
    _chats = [[NSArray alloc] initWithArray:chats copyItems:YES];
    _channel = [[WEALCapturedEventStream alloc] initWithSocket:socket peerPID:target.pid];
    if (!_channel) return nil;
    _condition = [NSCondition new];
    _packets = [NSMutableArray new];
    _mediaReads = [NSMutableDictionary new];
    dispatch_queue_t input = dispatch_queue_create("org.wendi.weal.capture-input", DISPATCH_QUEUE_SERIAL);
    _reader = dispatch_source_create(DISPATCH_SOURCE_TYPE_READ, _channel.socketDescriptor, 0, input);
    if (!_reader) return nil;
    __weak WEALCapturedSource *weakSelf = self;
    dispatch_source_set_event_handler(_reader, ^{ @autoreleasepool { [weakSelf readAvailable]; } });
    // Do not release/reuse this fd until the dispatch source has stopped using it.
    WEALCapturedEventStream *channel = _channel;
    dispatch_source_set_cancel_handler(_reader, ^{ [channel close]; });
    dispatch_resume(_reader);
    NSDictionary *hello = [self request:@"hello" args:@{@"protocol":@1, @"bootstrap_key":key}];
    if (![hello[@"protocol"] isEqual:@1] || ![hello[@"desktop_instance"] isEqual:target.instance]) return nil;
    return self;
}
- (void)dealloc { [self close]; }
- (void)close {
    [self abortMediaReads];
    [self finishHistoryRead:_historyRead result:nil cancel:NO];
    [self finishHistoryRead:_intervalRead result:nil cancel:NO];
    [self finishDirectoryRead:nil];
    _scope = nil; _subscription = nil; _events = nil;
    _mediaKinds = nil;
    _allowHistoryInterval = NO;
    _syncSentText = _syncSentMessages = NO;
    [_channel close];
    [_condition lock];
    _inputClosed = YES;
    [_packets removeAllObjects]; _pendingBytes = 0;
    [_condition broadcast];
    [_condition unlock];
    if (_reader) { dispatch_source_cancel(_reader); _reader = nil; }
}
// One background queue owns ALL socket reads. Main-thread control requests wait
// on its bounded inbox, while unsolicited events drain on the main run loop.
// Reading a response can never consume/disable the next event notification.
- (void)scheduleDrainLocked {
    if (_drainScheduled) return;
    _drainScheduled = YES;
    __weak WEALCapturedSource *weakSelf = self;
    CFRunLoopPerformBlock(CFRunLoopGetMain(), kCFRunLoopDefaultMode, ^{ [weakSelf drainEvents]; });
    CFRunLoopWakeUp(CFRunLoopGetMain());
}
- (void)readAvailable {
    for (;;) {
        NSData *packet = nil;
        WEALCaptureRead result = [_channel readPacket:&packet];
        if (result == WEALCaptureReadWaiting) return;
        [_condition lock];
        if (_inputClosed) { [_condition unlock]; return; }
        if (result == WEALCaptureReadClosed || _packets.count >= 128 || packet.length > 2 * 1024 * 1024 - _pendingBytes) {
            _inputClosed = YES;
            [_channel close];
            [_condition broadcast];
            [self scheduleDrainLocked];
            [_condition unlock];
            return;
        }
        [_packets addObject:packet]; _pendingBytes += packet.length;
        [_condition signal];
        [self scheduleDrainLocked];
        [_condition unlock];
    }
}
- (NSData *)nextPacketBefore:(NSTimeInterval)deadline {
    [_condition lock];
    while (!_packets.count && !_inputClosed) {
        NSTimeInterval left = deadline - NSProcessInfo.processInfo.systemUptime;
        if (left <= 0) break;
        [_condition waitUntilDate:[NSDate dateWithTimeIntervalSinceNow:left]];
    }
    NSData *packet = !_inputClosed && _packets.count ? _packets[0] : nil;
    if (packet) { [_packets removeObjectAtIndex:0]; _pendingBytes -= packet.length; }
    [_condition unlock];
    return packet;
}
- (NSDictionary *)request:(NSString *)op args:(NSDictionary *)args {
    if (!NSThread.isMainThread || !_channel || _channel.closed || ![_target isSameProcess]) return nil;
    NSString *qid = NSUUID.UUID.UUIDString;
    if (![_channel enqueueControl:@{@"id":qid, @"op":op, @"args":args}]) return nil;
    NSTimeInterval deadline = NSProcessInfo.processInfo.systemUptime + 3;
    // Bound work even if a faulty peer floods the channel during a handshake.
    for (NSUInteger count = 0; count < 256; ) {
        NSData *packet = [self nextPacketBefore:deadline];
        if (!packet || ![_target isSameProcess]) break;
        count++;
        const uint8_t *bytes = static_cast<const uint8_t *>(packet.bytes);
        if (bytes[0] == 1) {
            if (![self acceptEvent:[packet subdataWithRange:NSMakeRange(1, packet.length - 1)]]) break;
            continue;
        }
        NSDictionary *response = [NSJSONSerialization JSONObjectWithData:packet options:0 error:nullptr];
        if (![response isKindOfClass:NSDictionary.class]) break;
        if (response[@"state"]) {
            if (![self acceptNotice:response]) break;
            continue;
        }
        if (![response[@"id"] isEqual:qid]) break;
        if ([response[@"error"] isEqual:@YES]) return nil;
        if ([response[@"data"] isKindOfClass:NSDictionary.class]) return response[@"data"];
        break;
    }
    [self close];
    return nil;
}
- (BOOL)acceptNotice:(NSDictionary *)notice {
    if (![notice[@"state"] isEqual:@"login_ended"] || !_scope || ![notice[@"scope"] isEqual:_scope]) return NO;
    NSDictionary *old = _scope;
    [self abortMediaReads];
    [self finishHistoryRead:_historyRead result:nil cancel:NO];
    [self finishHistoryRead:_intervalRead result:nil cancel:NO];
    [self finishDirectoryRead:nil];
    _scope = nil; _subscription = nil;
    _mediaKinds = nil;
    _allowHistoryInterval = NO;
    id<WEALPersonalEvents> events = _events;
    _events = nil;
    [events loginEndedForScope:old];
    return YES;
}
- (BOOL)allowsConversation:(NSString *)chat {
    if (![chat isKindOfClass:NSString.class] || [chat isEqual:_scope[@"self_id"]]) return NO;
    auto identifier = weal::identifierBytes(chat);
    return (weal::person(identifier) || weal::room(identifier)) &&
        (_accountWide || [_chats containsObject:chat]);
}
- (BOOL)acceptEvent:(NSData *)json {
    if (!_scope || !_events || ![_target isSameProcess]) return NO;
    NSDictionary *event = [NSJSONSerialization JSONObjectWithData:json options:0 error:nullptr];
    if (![event isKindOfClass:NSDictionary.class] || !wealCaptureMatches(event, _scope) ||
        ![event[@"self_id"] isEqual:_scope[@"self_id"]] ||
        ![event[@"login_session_id"] isEqual:_scope[@"login_session_id"]] ||
        ![event[@"desktop_instance"] isEqual:_scope[@"desktop_instance"]] ||
        ![event[@"subscription_id"] isEqual:_subscription]) return NO;
    if ([event[@"weal_capture_media"] isEqual:@YES]) {
        NSDictionary *media = wealMediaEvent(event, _scope);
        NSString *kind = media[@"message"][0][@"data"][@"kind"];
        return [self allowsConversation:media[@"target_id"]] && wealMediaKindsAllow(_mediaKinds, kind, event[@"file_name"]) &&
            [_events receiveMediaHeader:event scope:_scope];
    }
    BOOL ownMessage = [event[@"post_type"] isEqual:@"weal_sent_message"];
    if (ownMessage || [event[@"post_type"] isEqual:@"weal_sent_text"])
        return (ownMessage ? _syncSentMessages : _syncSentText || _syncSentMessages) && [event[@"sender_id"] isEqual:_scope[@"self_id"]] &&
            [self allowsConversation:event[@"conversation_id"]] && [_events receiveEvent:event scope:_scope];
    NSString *chat = [event[@"message_type"] isEqual:@"group"] ? event[@"group_id"] : event[@"user_id"];
    if (![self allowsConversation:chat]) return NO;
    return [_events receiveEvent:event scope:_scope];
}
- (void)drainEvents {
    [_condition lock];
    _drainScheduled = NO;
    BOOL closed = _inputClosed;
    [_condition unlock];
    if (closed) { [self close]; return; }
    for (NSUInteger count = 0; count < 128; count++) {
        NSData *packet = [self nextPacketBefore:0];
        if (!packet) return;
        const uint8_t *bytes = static_cast<const uint8_t *>(packet.bytes);
        BOOL accepted;
        if (bytes[0] == 1) accepted = [self acceptEvent:[packet subdataWithRange:NSMakeRange(1, packet.length - 1)]];
        else {
            NSDictionary *notice = [NSJSONSerialization JSONObjectWithData:packet options:0 error:nullptr];
            accepted = [notice isKindOfClass:NSDictionary.class] && [self acceptNotice:notice];
        }
        if (!accepted) { [self close]; return; }
    }
    [_condition lock];
    if (_packets.count) [self scheduleDrainLocked];
    [_condition unlock];
}
- (NSDictionary *)status { return [self request:@"get_status" args:@{}] ?: @{@"online":@NO}; }
- (NSDictionary *)loginInfo {
    NSDictionary *info = [self request:@"get_login_info" args:@{}];
    NSDictionary *details = info[@"weal"];
    if (![info isKindOfClass:NSDictionary.class] || ![details isKindOfClass:NSDictionary.class] ||
        !weal::person(weal::identifierBytes(info[@"user_id"])) ||
        ![details[@"desktop_instance"] isEqual:_target.instance] ||
        ![details[@"login_session_id"] isKindOfClass:NSString.class] ||
        ![[NSUUID alloc] initWithUUIDString:details[@"login_session_id"]]) return nil;
    for (NSString *key in @[@"scoped_text", @"native_quote", @"send_receipts"]) {
        id value = details[key];
        if (!value || CFGetTypeID((__bridge CFTypeRef)value) != CFBooleanGetTypeID()) return nil;
    }
    return info;
}
- (void)finishDirectoryRead:(NSDictionary *)result {
    WEALCapturedHistoryRead *read = _directoryRead;
    if (!read) return;
    _directoryRead = nil; [read.timer invalidate]; read.timer = nil;
    void (^completion)(NSDictionary *) = read.completion; read.completion = nil;
    if (completion) dispatch_async(dispatch_get_main_queue(), ^{ completion(result); });
}
- (void)advanceDirectoryRead {
    WEALCapturedHistoryRead *read = _directoryRead;
    if (!read) return;
    if (_scope || _channel.closed || ![_target isSameProcess] || NSProcessInfo.processInfo.systemUptime >= read.deadline) {
        [self finishDirectoryRead:nil]; return;
    }
    NSDictionary *reply = [self request:@"get_contacts" args:@{@"scope":read.scope, @"cursor":read.token}];
    if (_directoryRead != read) return;
    if (reply[@"pending"] && [reply[@"scope"] isEqual:read.scope] && [reply[@"pending"] isEqual:read.token]) return;
    [self finishDirectoryRead:reply];
}
- (void)readContactPage:(NSDictionary *)request completion:(void (^)(NSDictionary *))completion {
    if (_directoryRead || _scope || !completion) { if (completion) completion(nil); return; }
    NSDictionary *reply = [self request:@"get_contacts" args:request];
    NSString *token = reply[@"pending"];
    if (!token) { completion(reply); return; }
    if (![reply[@"scope"] isEqual:request[@"scope"]] || ![token isKindOfClass:NSString.class] ||
        ![[NSUUID alloc] initWithUUIDString:token]) { completion(nil); return; }
    WEALCapturedHistoryRead *read = [WEALCapturedHistoryRead new];
    read.scope = request[@"scope"]; read.token = token; read.completion = completion;
    read.deadline = NSProcessInfo.processInfo.systemUptime + 29;
    _directoryRead = read;
    __weak WEALCapturedSource *weakSelf = self;
    read.timer = [NSTimer scheduledTimerWithTimeInterval:0.1 repeats:YES block:^(NSTimer *) { [weakSelf advanceDirectoryRead]; }];
}
- (NSDictionary *)contactPage:(NSDictionary *)request {
    return !_scope ? [self request:@"get_contacts" args:request] : nil;
}
- (BOOL)selectConversations:(NSArray *)chats scope:(NSDictionary *)scope {
    if (_scope || ![chats isKindOfClass:NSArray.class] || !chats.count || chats.count > 512) return NO;
    for (id chat in chats) {
        auto id = weal::identifierBytes(chat);
        if ((!weal::person(id) && !weal::room(id)) || [chat isEqual:scope[@"self_id"]]) return NO;
    }
    NSDictionary *info = [self loginInfo];
    if (![info[@"user_id"] isEqual:scope[@"self_id"]] ||
        ![info[@"weal"][@"login_session_id"] isEqual:scope[@"login_session_id"]] ||
        ![info[@"weal"][@"desktop_instance"] isEqual:scope[@"desktop_instance"]]) return NO;
    _chats = [[NSArray alloc] initWithArray:chats copyItems:YES];
    return YES;
}
- (BOOL)subscribe:(NSDictionary *)scope permissions:(NSDictionary *)permissions events:(id<WEALPersonalEvents>)events {
    id accountWide = permissions[@"account_scope"] ?: @NO;
    if (CFGetTypeID((__bridge CFTypeRef)accountWide) != CFBooleanGetTypeID() ||
        _scope || !events || (!_chats.count && ![accountWide isEqual:@YES])) return NO;
    NSDictionary *info = [self loginInfo];
    NSDictionary *expected = info ? @{@"self_id":info[@"user_id"], @"login_session_id":info[@"weal"][@"login_session_id"],
                                    @"desktop_instance":_target.instance} : nil;
    if (![scope isEqual:expected]) return NO;
    NSDictionary *answer = [self request:@"subscribe" args:@{@"scope":scope, @"conversations":_chats, @"permissions":permissions}];
    NSString *subscription = answer[@"subscription_id"];
    if (![answer[@"scope"] isEqual:scope] || ![subscription isKindOfClass:NSString.class] ||
        ![[NSUUID alloc] initWithUUIDString:subscription]) { [self close]; return NO; }
    _scope = [scope copy]; _subscription = [subscription copy]; _events = events; _accountWide = [accountWide isEqual:@YES];
    _mediaKinds = [permissions[@"attachment_kinds"] isKindOfClass:NSArray.class] ? [permissions[@"attachment_kinds"] copy] : @[];
    _allowHistoryInterval = [permissions[@"recover_messages"] isEqual:@YES];
    _syncSentText = [permissions[@"sync_sent_text"] isEqual:@YES];
    _syncSentMessages = [permissions[@"sync_sent_messages"] isEqual:@YES];
    return YES;
}
- (NSDictionary *)outbound:(NSString *)op command:(NSDictionary *)command {
    if (!_scope || !_subscription) return nil;
    for (NSString *key in @[@"self_id", @"desktop_instance", @"login_session_id"])
        if (![command[key] isEqual:_scope[key]]) return nil;
    return [self request:op args:@{@"scope":_scope, @"subscription_id":_subscription, @"command":command}];
}
- (void)finishHistoryRead:(WEALCapturedHistoryRead *)read result:(NSDictionary *)result cancel:(BOOL)cancel {
    if (!read || read != (read.interval ? _intervalRead : _historyRead)) return;
    if (read.interval) _intervalRead = nil;
    else _historyRead = nil;
    [read.timer invalidate]; read.timer = nil;
    void (^completion)(NSDictionary *) = read.completion; read.completion = nil;
    if (cancel && [_scope isEqual:read.scope] && [_subscription isEqual:read.subscription] && !_channel.closed)
        [self request:read.interval ? @"interval_cancel" : @"history_cancel" args:@{@"scope":read.scope,
            @"subscription_id":read.subscription, @"command":@{(read.interval ? @"interval_id" : @"history_id"):read.token}}];
    if (completion) dispatch_async(dispatch_get_main_queue(), ^{ completion(result); });
}
- (void)advanceHistoryRead:(WEALCapturedHistoryRead *)read {
    if (!read || read != (read.interval ? _intervalRead : _historyRead)) return;
    if (![_scope isEqual:read.scope] || ![_subscription isEqual:read.subscription] || _channel.closed || ![_target isSameProcess] ||
        (read.interval && !_allowHistoryInterval) ||
        NSProcessInfo.processInfo.systemUptime >= read.deadline) {
        [self finishHistoryRead:read result:nil cancel:YES]; return;
    }
    NSString *field = read.interval ? @"interval_id" : @"history_id";
    NSDictionary *reply = [self request:read.interval ? @"interval_poll" : @"history_poll" args:@{@"scope":read.scope,
        @"subscription_id":read.subscription, @"command":@{field:read.token}}];
    if (read != (read.interval ? _intervalRead : _historyRead)) return;
    if (![reply[field] isEqual:read.token] || ![_scope isEqual:read.scope] || ![_subscription isEqual:read.subscription]) {
        [self finishHistoryRead:read result:nil cancel:YES]; return;
    }
    if ([reply[@"state"] isEqual:@"pending"]) return;
    NSDictionary *result = [reply[@"state"] isEqual:@"ready"] && [reply[@"data"] isKindOfClass:NSDictionary.class] ? reply[@"data"] : nil;
    [self finishHistoryRead:read result:result cancel:NO];
}
- (void)beginHistoryRead:(NSDictionary *)request interval:(BOOL)interval completion:(void (^)(NSDictionary *))completion {
    if (!completion) return;
    if ((interval ? _intervalRead : _historyRead) || !_scope || !_subscription ||
        (interval && (!_allowHistoryInterval || ![self allowsConversation:request[@"conversation_id"]]))) {
        completion(nil); return;
    }
    NSDictionary *scope = _scope;
    NSString *subscription = _subscription;
    NSDictionary *reply = [self outbound:interval ? @"interval_begin" : @"history_begin" command:request];
    NSString *token = reply[interval ? @"interval_id" : @"history_id"];
    if (![scope isEqual:_scope] || ![subscription isEqual:_subscription] ||
        ![token isKindOfClass:NSString.class] || ![[NSUUID alloc] initWithUUIDString:token]) {
        completion(nil); return;
    }
    WEALCapturedHistoryRead *read = [WEALCapturedHistoryRead new];
    read.scope = scope; read.subscription = subscription; read.token = token;
    read.interval = interval; read.completion = completion;
    read.deadline = NSProcessInfo.processInfo.systemUptime + 14;
    if (interval) _intervalRead = read;
    else _historyRead = read;
    __weak WEALCapturedSource *weakSelf = self;
    __weak WEALCapturedHistoryRead *weakRead = read;
    read.timer = [NSTimer scheduledTimerWithTimeInterval:0.1 repeats:YES block:^(NSTimer *) { [weakSelf advanceHistoryRead:weakRead]; }];
    [self advanceHistoryRead:read];
}
- (void)historyText:(NSDictionary *)request completion:(void (^)(NSDictionary *))completion {
    [self beginHistoryRead:request interval:NO completion:completion];
}
- (void)historyIntervalPage:(NSDictionary *)request completion:(void (^)(NSDictionary *))completion {
    [self beginHistoryRead:request interval:YES completion:completion];
}
- (void)cancelHistoryInterval { [self finishHistoryRead:_intervalRead result:nil cancel:YES]; }
- (NSDictionary *)sendText:(NSDictionary *)request { return [self outbound:@"text" command:request]; }
- (NSDictionary *)sendQuote:(NSDictionary *)request { return [self outbound:@"quote" command:request]; }
- (NSDictionary *)receipt:(NSDictionary *)request { return [self outbound:@"receipt" command:request]; }
- (NSData *)attachment:(NSDictionary *)request { (void)request; return nil; }
- (void)finishMediaRead:(WEALCapturedMediaRead *)read asset:(NSDictionary *)asset cancel:(BOOL)cancel {
    if (!read || _mediaReads[read.token] != read) return;
    [_mediaReads removeObjectForKey:read.token];
    _mediaReserved -= read.reserved;
    [read.timer invalidate]; read.timer = nil;
    void (^completion)(NSDictionary *) = read.completion;
    read.completion = nil;
    if (cancel && [_scope isEqual:read.scope] && _subscription && !_channel.closed)
        [self request:@"media_cancel" args:@{@"scope":_scope, @"subscription_id":_subscription,
            @"command":@{@"transfer_id":read.token}}];
    // Completion must not reenter the synchronous control-response parser.
    if (completion) dispatch_async(dispatch_get_main_queue(), ^{ completion(asset); });
}
- (void)abortMediaReads {
    for (WEALCapturedMediaRead *read in _mediaReads.allValues) [self finishMediaRead:read asset:nil cancel:NO];
}
- (void)advanceMediaRead:(WEALCapturedMediaRead *)read {
    if (_mediaReads[read.token] != read) return;
    if (![_scope isEqual:read.scope] || !_subscription || _channel.closed || ![_target isSameProcess] ||
        read.deadline <= NSProcessInfo.processInfo.systemUptime) {
        [self finishMediaRead:read asset:nil cancel:YES]; return;
    }
    BOOL reading = read.descriptor != nil;
    NSDictionary *command = reading ? @{@"transfer_id":read.token, @"offset":@(read.bytes.length)} : @{@"transfer_id":read.token};
    NSDictionary *reply = [self request:reading ? @"media_chunk" : @"media_poll"
        args:@{@"scope":read.scope, @"subscription_id":_subscription, @"command":command}];
    // A login-ended notice or channel close may complete all reads inside request.
    if (_mediaReads[read.token] != read) return;
    if (![reply[@"transfer_id"] isEqual:read.token] || ![_scope isEqual:read.scope] ||
        read.deadline <= NSProcessInfo.processInfo.systemUptime) {
        [self finishMediaRead:read asset:nil cancel:YES]; return;
    }
    if (!reading) {
        if ([reply[@"state"] isEqual:@"pending"]) return;
        NSDictionary *descriptor = reply[@"asset"], *header = reply[@"header"];
        if (![reply[@"state"] isEqual:@"ready"] || ![reply[@"scope"] isEqual:read.scope] ||
            !wealMediaDescriptorMatches(descriptor, header, read.request, read.scope) ||
            [descriptor[@"size"] unsignedIntegerValue] > 32 * 1024 * 1024 - _mediaReserved) {
            [self finishMediaRead:read asset:nil cancel:YES]; return;
        }
        read.reserved = [descriptor[@"size"] unsignedIntegerValue]; _mediaReserved += read.reserved;
        read.header = header; read.descriptor = descriptor; read.bytes = [NSMutableData new];
        [read.timer invalidate];
        __weak WEALCapturedSource *weakSelf = self;
        read.timer = [NSTimer scheduledTimerWithTimeInterval:0.02 repeats:YES block:^(NSTimer *) { [weakSelf advanceMediaRead:read]; }];
        return;
    }
    NSString *encoded = reply[@"data"];
    NSData *chunk = [encoded isKindOfClass:NSString.class] && encoded.length <= 87384 ?
        [[NSData alloc] initWithBase64EncodedString:encoded options:0] : nil;
    id done = reply[@"done"];
    NSUInteger remaining = read.reserved - read.bytes.length;
    if (!mediaInteger(reply[@"offset"], read.reserved, YES) || [reply[@"offset"] unsignedIntegerValue] != read.bytes.length ||
        !chunk.length || chunk.length != MIN(NSUInteger{65536}, remaining) ||
        ![[chunk base64EncodedStringWithOptions:0] isEqual:encoded] || !done ||
        CFGetTypeID((__bridge CFTypeRef)done) != CFBooleanGetTypeID() || [done boolValue] != (chunk.length == remaining)) {
        [self finishMediaRead:read asset:nil cancel:YES]; return;
    }
    [read.bytes appendData:chunk];
    if (![done boolValue]) return;
    NSMutableDictionary *asset = [@{@"scope":read.scope, @"header":read.header,
        @"mime":read.descriptor[@"mime"], @"bytes":[read.bytes copy]} mutableCopy];
    if ([read.request[@"kind"] isEqual:@"emoticon"]) {
        asset[@"transport"] = read.descriptor[@"transport"];
        asset[@"native_download"] = read.descriptor[@"native_download"];
    }
    NSDictionary *verified = wealMediaReply(asset, read.request, read.scope);
    if (![verified[@"descriptor"] isEqual:read.descriptor]) asset = nil;
    [self finishMediaRead:read asset:asset cancel:NO];
}
- (void)mediaForIncomingMessage:(NSDictionary *)request completion:(void (^)(NSDictionary *))completion {
    if (!completion) return;
    if (!NSThread.isMainThread || !_scope || !_subscription || _mediaReads.count >= 6 ||
        !wealValidMediaRequest(request, _scope) ||
        !wealMediaKindsAllow(_mediaKinds, request[@"kind"], request[@"file_name"]) || ![self allowsConversation:request[@"conversation_id"]]) {
        dispatch_async(dispatch_get_main_queue(), ^{ completion(nil); }); return;
    }
    NSDictionary *scope = _scope;
    NSDictionary *answer = [self request:@"media_begin" args:@{@"scope":scope, @"subscription_id":_subscription, @"command":request}];
    NSString *token = answer[@"transfer_id"];
    if (![answer[@"state"] isEqual:@"pending"] || ![token isKindOfClass:NSString.class] ||
        ![[NSUUID alloc] initWithUUIDString:token] || _mediaReads[token] || ![_scope isEqual:scope]) {
        dispatch_async(dispatch_get_main_queue(), ^{ completion(nil); }); return;
    }
    auto *read = [WEALCapturedMediaRead new];
    read.token = token; read.scope = scope; read.request = request; read.completion = completion;
    read.deadline = NSProcessInfo.processInfo.systemUptime + 40;
    _mediaReads[token] = read;
    __weak WEALCapturedSource *weakSelf = self;
    read.timer = [NSTimer scheduledTimerWithTimeInterval:0.25 repeats:YES block:^(NSTimer *) { [weakSelf advanceMediaRead:read]; }];
}
@end

id<WEALPersonalSource> WEALOpenCapturedPersonalSource(int socket, WEALDesktopTarget *target, NSString *key, NSArray<NSString *> *chats) {
    return [[WEALCapturedSource alloc] initWithSocket:socket target:target key:key chats:chats];
}
