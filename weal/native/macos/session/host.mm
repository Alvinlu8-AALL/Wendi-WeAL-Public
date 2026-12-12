#import "provider.h"
#import "capture-scope.h"
#import "media.h"
#import "message-id.h"
#import "../quote-media.h"
#include "../identifiers.h"
#include "../sent-message.h"
#import <AppKit/AppKit.h>
#include <arpa/inet.h>
#include <cerrno>
#include <csignal>
#include <cstring>
#include <cstdlib>
#include <fcntl.h>
#include <mutex>
#include <poll.h>
#include <unistd.h>
#include <vector>

static constexpr size_t eventLimit = 262144;
static constexpr size_t assetLimit = 20 * 1024 * 1024;
static std::mutex outputLock;

static bool writeAll(const void *buffer, size_t size) {
    auto *bytes = static_cast<const uint8_t *>(buffer);
    while (size) {
        ssize_t count = write(STDOUT_FILENO, bytes, size);
        if (count < 0 && errno == EINTR) continue;
        if (count <= 0) return false;
        bytes += count;
        size -= count;
    }
    return true;
}

// Control JSON starts with '{'. An event has a one-byte tag followed by its
// original JSON. A binary asset has a zero tag and a 36-byte ASCII request ID.
static void output(NSData *prefix, NSData *data) {
    uint32_t size = htonl((uint32_t)(prefix.length + data.length));
    std::lock_guard<std::mutex> guard(outputLock);
    if (!writeAll(&size, sizeof(size)) || !writeAll(prefix.bytes, prefix.length) ||
        !writeAll(data.bytes, data.length)) _exit(0);
}

static NSData *jsonPayload(NSDictionary *value, NSUInteger limit) {
    if (![NSJSONSerialization isValidJSONObject:value]) return nil;
    NSData *data = [NSJSONSerialization dataWithJSONObject:value options:0 error:nullptr];
    return data.length && data.length <= limit ? data : nil;
}

static bool packet(NSDictionary *value) {
    NSData *data = jsonPayload(value, eventLimit);
    if (!data) return false;
    output(nil, data);
    return true;
}

static NSDictionary *scopeOf(NSDictionary *value) {
    id selfID = value[@"self_id"], login = value[@"login_session_id"], desktop = value[@"desktop_instance"];
    if (![selfID isKindOfClass:NSString.class] || ![login isKindOfClass:NSString.class] ||
        ![desktop isKindOfClass:NSDictionary.class] || ![desktop[@"pid"] isKindOfClass:NSNumber.class] ||
        ![desktop[@"started_us"] isKindOfClass:NSNumber.class]) return nil;
    return @{@"self_id":selfID, @"login_session_id":login, @"desktop_instance":desktop};
}

// Keep only the fields needed to address a reply. The account and chat come
// from the incoming header, independently of the later outbound request.
static NSDictionary *incomingRoute(NSDictionary *event, NSDictionary *scope) {
    if (!wealCaptureMatches(event, scope) || ![scope[@"self_id"] isEqual:event[@"self_id"]] ||
        ![event[@"post_type"] isEqual:@"message"] || [event[@"is_self"] isEqual:@YES]) return nil;
    id sender = event[@"sender"];
    if (sender && ![sender isKindOfClass:NSDictionary.class]) return nil;
    NSString *author = sender[@"user_id"] ?: event[@"user_id"];
    if (!weal::person(weal::identifierBytes(author)) || [author isEqual:scope[@"self_id"]] ||
        (event[@"user_id"] && ![author isEqual:event[@"user_id"]])) return nil;
    BOOL group = [event[@"message_type"] isEqual:@"group"];
    id groupID = event[@"group_id"];
    if (!group && (![event[@"message_type"] isEqual:@"private"] ||
        (groupID && groupID != NSNull.null && ![groupID isEqual:@""]))) return nil;
    NSString *chat = group ? event[@"group_id"] : author;
    if ((group && !weal::room(weal::identifierBytes(chat))) ||
        (event[@"target_id"] && ![chat isEqual:event[@"target_id"]])) return nil;
    if ((event[@"sender_wxid"] && ![author isEqual:event[@"sender_wxid"]]) ||
        (event[@"from_wxid"] && ![author isEqual:event[@"from_wxid"]] && ![chat isEqual:event[@"from_wxid"]]) ||
        (event[@"to_wxid"] && ![scope[@"self_id"] isEqual:event[@"to_wxid"]] &&
         !(group && [chat isEqual:event[@"to_wxid"]]))) return nil;
    NSString *messageID = incomingServerID(event[@"message_id"]);
    if (!messageID) return nil;
    NSMutableDictionary *route = [@{@"self_id":scope[@"self_id"], @"desktop_instance":scope[@"desktop_instance"],
        @"login_session_id":scope[@"login_session_id"], @"conversation_id":[chat copy],
        @"origin_server_id":messageID, @"origin_sender_id":[author copy]} mutableCopy];
    id parts = event[@"message"];
    id part = [parts isKindOfClass:NSArray.class] && [parts count] == 1 ? parts[0] : nil;
    if (!group && [part isKindOfClass:NSDictionary.class] && [event[@"native_type"] isEqual:@49] &&
        [event[@"native_subtype"] isEqual:@57] &&
        ([part[@"type"] isEqual:@"weal_text_quote"] || [part[@"type"] isEqual:@"weal_card_quote"])) route[@"card_subtype"] = @57;
    if ([part isKindOfClass:NSDictionary.class] && [part[@"type"] isEqual:@"weal_native_media"] &&
        [part[@"data"] isKindOfClass:NSDictionary.class]) {
        id kind = part[@"data"][@"kind"];
        uint32_t type = wealQuoteMediaType(kind);
        if (type && [event[@"native_type"] isEqual:@(type)] &&
            (type != 49 || ([event[@"native_subtype"] isEqual:@6] && wealValidMediaFileName(event[@"file_name"]) &&
             [event[@"file_name"] isEqual:part[@"data"][@"name"]]))) {
            route[@"media_kind"] = kind;
            if (type == 49) route[@"file_name"] = [event[@"file_name"] copy];
        }
    }
    return route;
}

typedef BOOL (^ConversationFilter)(NSString *);
static int acceptsCapturedChat(void *context, const char *chat) {
    ConversationFilter allow = (__bridge ConversationFilter)context;
    return allow(@(chat)) ? 1 : 0;
}

@interface SessionEvents : NSObject <WEALPersonalEvents>
@property (nonatomic, strong) WEALDesktopTarget *target;
@property (atomic, copy) NSDictionary *scope;
@property (atomic, copy) NSDictionary *permissions;
@property (nonatomic) BOOL historyRead, directoryRead;
@property (atomic, copy) NSString *historyIntervalRequest;
@property (atomic) BOOL loginEnded;
@property (nonatomic) BOOL supportsMediaLookup; // Set before subscription.
@property (nonatomic) NSUInteger mediaReads; // Main run loop only.
@property (nonatomic, readonly) NSCache<NSArray *, NSDictionary *> *originals;
- (void)beginSubscription:(NSDictionary *)scope permissions:(NSDictionary *)permissions;
- (BOOL)confirmSubscription:(NSDictionary *)scope requestID:(NSString *)qid;
- (void)clearSubscription;
@end

@implementation SessionEvents {
    // A source may call back inside subscribe, before its final identity check.
    NSMutableArray<NSArray *> *_openingEvents;
    NSUInteger _openingBytes;
    BOOL _openingOverflow;
}
- (instancetype)init {
    if ((self = [super init])) {
        _originals = [NSCache new];
        _originals.countLimit = 512;
    }
    return self;
}
- (void)beginSubscription:(NSDictionary *)scope permissions:(NSDictionary *)permissions {
    @synchronized (self) {
        _openingEvents = [NSMutableArray new];
        _openingBytes = 0;
        _openingOverflow = NO;
        self.permissions = permissions;
        self.scope = scope;
    }
}
// Caller holds the subscription lock. Only an event written to WeAL can
// supply a cached destination for a later reply.
- (void)publish:(NSData *)data route:(NSDictionary *)route {
    const uint8_t tag = 1;
    output([NSData dataWithBytes:&tag length:1], data);
    if (route[@"origin_server_id"] && ([self.permissions[@"text"] boolValue] || [self.permissions[@"quote"] boolValue])) {
        NSArray *key = @[self.scope, route[@"conversation_id"], route[@"origin_server_id"]];
        NSDictionary *old = [self.originals objectForKey:key];
        // A duplicate file may fall back to its visible card if the capture
        // cache already has the original. Keep the verified file header.
        if (old[@"media_kind"] && !route[@"media_kind"] &&
            [old[@"origin_sender_id"] isEqual:route[@"origin_sender_id"]]) return;
        [self.originals setObject:route forKey:key];
    }
}
- (BOOL)confirmSubscription:(NSDictionary *)scope requestID:(NSString *)qid {
    @synchronized (self) {
        if (![self.scope isEqual:scope] || !_openingEvents || _openingOverflow ||
            !packet(@{@"id":qid, @"data":scope})) return NO;
        for (NSArray *entry in _openingEvents) [self publish:entry[0] route:entry[1]];
        _openingEvents = nil;
        _openingBytes = 0;
        return YES;
    }
}
- (void)clearSubscription {
    @synchronized (self) {
        self.scope = nil;
        self.permissions = nil;
        self.historyIntervalRequest = nil;
        _openingEvents = nil;
        _openingBytes = 0;
        [self.originals removeAllObjects];
    }
}
- (void)loginEndedForScope:(NSDictionary *)scope {
    @synchronized (self) {
        NSDictionary *bound = self.scope;
        if (![bound isEqual:scope]) return;
        self.loginEnded = YES;
        [self clearSubscription];
        packet(@{@"state":@"login_ended", @"scope":bound});
    }
}
- (BOOL)receiveEvent:(NSDictionary *)event scope:(NSDictionary *)scope {
    NSDictionary *boundScope = self.scope;
    if (![boundScope isEqual:scope] || ![self.target isSameProcess]) return NO;
    BOOL ownMessage = [event[@"post_type"] isEqual:@"weal_sent_message"];
    BOOL ownSent = ownMessage || [event[@"post_type"] isEqual:@"weal_sent_text"];
    NSDictionary *route = ownSent ? @{} : incomingRoute(event, boundScope);
    if (!route) return NO;
    if (ownSent) {
        NSString *chat = event[@"conversation_id"], *text = event[@"text"];
        NSNumber *time = event[@"time_ms"];
        id type = ownMessage ? event[@"native_type"] : @1;
        BOOL allowMessages = [self.permissions[@"sync_sent_messages"] isEqual:@YES];
        BOOL allowed = ownMessage ? allowMessages : allowMessages || [self.permissions[@"sync_sent_text"] isEqual:@YES];
        if (!allowed || !wealCaptureMatches(event, boundScope) ||
            ![type isKindOfClass:NSNumber.class] || CFGetTypeID((__bridge CFTypeRef)type) == CFBooleanGetTypeID() ||
            CFNumberIsFloatType((__bridge CFNumberRef)type) || [type unsignedLongLongValue] > UINT32_MAX ||
            !weal::sentMessageType([type unsignedIntValue]) ||
            ![event[@"self_id"] isEqual:boundScope[@"self_id"]] || ![event[@"sender_id"] isEqual:boundScope[@"self_id"]] ||
            (!weal::person(weal::identifierBytes(chat)) && !weal::room(weal::identifierBytes(chat))) ||
            [chat isEqual:boundScope[@"self_id"]] || !incomingServerID(event[@"server_id"]) ||
            ![text isKindOfClass:NSString.class] || [text lengthOfBytesUsingEncoding:NSUTF8StringEncoding] > 16384 ||
            ([type isEqual:@1] && ![text stringByTrimmingCharactersInSet:NSCharacterSet.whitespaceAndNewlineCharacterSet].length) ||
            ![time isKindOfClass:NSNumber.class] || CFGetTypeID((__bridge CFTypeRef)time) == CFBooleanGetTypeID() ||
            CFNumberIsFloatType((__bridge CFNumberRef)time) || time.unsignedLongLongValue == 0 ||
            time.unsignedLongLongValue > 9007199254740991ULL) return NO;
    }
    NSMutableDictionary *bound = [event mutableCopy];
    [bound addEntriesFromDictionary:boundScope];
    if (!ownSent) bound[@"message_id"] = route[@"origin_server_id"];
    NSData *data = jsonPayload(bound, eventLimit - 1);
    if (!data) return NO;
    @synchronized (self) {
        if (![self.scope isEqual:boundScope]) return NO;
        if (_openingEvents) {
            // Use the same pending-event budget as the WeAL receiver.
            NSUInteger size = data.length + 1;
            if (_openingOverflow) return NO;
            if (_openingEvents.count >= 128 || size + _openingBytes > 2 * 1024 * 1024) {
                _openingOverflow = YES;
                [_openingEvents removeAllObjects];
                return NO;
            }
            [_openingEvents addObject:@[data, route]];
            _openingBytes += size;
        } else {
            [self publish:data route:route];
        }
        return YES;
    }
}
- (BOOL)receiveMediaHeader:(NSDictionary *)header scope:(NSDictionary *)scope {
    if (!self.supportsMediaLookup || ![self.scope isEqual:scope]) return NO;
    NSMutableDictionary *event = [wealMediaEvent(header, scope) mutableCopy];
    if (!event) return NO;
    event[@"native_type"] = header[@"native_type"];
    NSString *kind = event[@"message"][0][@"data"][@"kind"];
    if (!wealMediaKindsAllow(self.permissions[@"attachment_kinds"], kind, header[@"file_name"])) return NO;
    return [self receiveEvent:event scope:scope];
}
- (BOOL)receiveObject:(const weal_receive_request *)request inChat:(NSString *)chat scope:(NSDictionary *)scope {
    return [self receiveObject:request inChat:chat scope:scope msgsource:nil];
}
- (BOOL)receiveObject:(const weal_receive_request *)request inChat:(NSString *)chat scope:(NSDictionary *)scope
            msgsource:(NSString *)msgsource {
    auto identifier = weal::identifierBytes(chat);
    if (!weal::person(identifier) && !weal::room(identifier)) return NO;
    return [self receiveObject:request scope:scope msgsource:msgsource allowConversation:^BOOL(NSString *candidate) {
        return [chat isEqualToString:candidate];
    }];
}
- (BOOL)receiveObject:(const weal_receive_request *)request scope:(NSDictionary *)scope msgsource:(NSString *)msgsource
    allowConversation:(BOOL (NS_NOESCAPE ^)(NSString *conversation))allow {
    if (!allow || !request || request->abi_version != 1 || request->struct_size != sizeof(*request) || ![self.scope isEqual:scope] ||
        !request->account || ![scope[@"self_id"] isEqual:[NSString stringWithUTF8String:request->account]] ||
        ![self.target isSameProcess]) return NO;
    ConversationFilter selected = ^BOOL(NSString *chat) {
        return allow(chat) && [self.scope isEqual:scope] && [self.target isSameProcess];
    };
    std::vector<char> bytes(eventLimit + 1);
    size_t length = 0;
    if (weal_mac_receive_decode_matching(request, acceptsCapturedChat, (__bridge void *)selected,
                                         bytes.data(), bytes.size(), &length) != WEAL_RECEIVE_OK)
        return NO;
    NSData *data = [NSData dataWithBytesNoCopy:bytes.data() length:length freeWhenDone:NO];
    NSDictionary *decoded = [NSJSONSerialization JSONObjectWithData:data options:0 error:nullptr];
    if (![decoded isKindOfClass:NSDictionary.class]) return NO;
    NSMutableDictionary *event = [decoded mutableCopy];
    event[@"post_type"] = @"message";
    if ([event[@"message_type"] isEqual:@"group"] && [msgsource isKindOfClass:NSString.class] &&
        msgsource.length && msgsource.length <= 32768) event[@"msgsource"] = [msgsource copy];
    return [self receiveEvent:event scope:scope];
}
@end

// An unreadable identity refuses this request. A valid replacement identity
// from the same desktop also ends the old subscription.
static NSDictionary *currentIdentity(id<WEALPersonalSource> source, SessionEvents *events, NSDictionary *scope) {
    if (events.loginEnded || (scope && ![events.scope isEqual:scope])) return nil;
    NSDictionary *identity = [source loginInfo];
    if (![identity isKindOfClass:NSDictionary.class] || ![events.target isCurrent]) return nil;
    NSDictionary *details = identity[@"weal"];
    if (![details isKindOfClass:NSDictionary.class] || ![details[@"version"] isEqual:@1] ||
        ![events.target.instance isEqual:details[@"desktop_instance"]]) return nil;
    NSString *login = details[@"login_session_id"], *account = identity[@"user_id"];
    if (![login isKindOfClass:NSString.class] || login.length != 36 ||
        ![account isKindOfClass:NSString.class] || !account.length || account.length > 127) return nil;
    NSUUID *uuid = [[NSUUID alloc] initWithUUIDString:login];
    if (![uuid.UUIDString.lowercaseString isEqual:login]) return nil;
    uuid_t bytes;
    [uuid getUUIDBytes:bytes];
    if ((bytes[6] >> 4) != 4 || (bytes[8] & 0xc0) != 0x80 || !weal::person(weal::identifierBytes(account))) return nil;
    if (scope && (![account isEqual:scope[@"self_id"]] || ![login isEqual:scope[@"login_session_id"]])) {
        [events loginEndedForScope:scope];
        return nil;
    }
    return (!events.loginEnded && (!scope || [events.scope isEqual:scope])) ? identity : nil;
}

static BOOL directoryIdentity(id<WEALPersonalSource> source, SessionEvents *events, NSDictionary *scope) {
    if (events.scope || events.loginEnded || !scope) return NO;
    NSDictionary *info = currentIdentity(source, events, nil);
    return [info[@"user_id"] isEqual:scope[@"self_id"]] &&
        [info[@"weal"][@"login_session_id"] isEqual:scope[@"login_session_id"]] &&
        [info[@"weal"][@"desktop_instance"] isEqual:scope[@"desktop_instance"]];
}

static bool offersAttachment(NSDictionary *capabilities, id kind) {
    if (![capabilities[@"read_attachments"] isEqual:@YES] || ![kind isKindOfClass:NSString.class]) return false;
    id kinds = capabilities[@"attachment_kinds"] ?: @[@"image", @"file"];
    return [kinds isKindOfClass:NSArray.class] && [kinds containsObject:kind];
}

static bool offersMediaQuote(NSDictionary *capabilities, id kind) {
    return wealQuoteMediaType(kind) && [capabilities[@"native_quote"] isEqual:@YES] && offersAttachment(capabilities, kind) &&
           [capabilities[@"quote_media_kinds"] isKindOfClass:NSArray.class] && [capabilities[@"quote_media_kinds"] containsObject:kind];
}

static NSDictionary *lookupOriginalRoute(id<WEALPersonalSource> source, SessionEvents *events,
                                         NSDictionary *scope, NSString *chat, NSString *serverID) {
    if ([source respondsToSelector:@selector(incomingHeaderInConversation:serverID:scope:)]) {
        NSDictionary *header = [source incomingHeaderInConversation:chat serverID:serverID scope:scope];
        if (![header isKindOfClass:NSDictionary.class] || ![scope isEqual:scopeOf(header)]) return nil;
        return incomingRoute(header, scope);
    }
    if (![source respondsToSelector:@selector(inspectIncomingObjectInConversation:serverID:scope:inspect:)]) return nil;
    // replyToOriginal validated the canonical decimal, including its uint64 upper bound.
    uint64_t expected = std::strtoull(serverID.UTF8String, nullptr, 10);
    __block NSDictionary *route = nil;
    __block BOOL visited = NO;
    [source inspectIncomingObjectInConversation:chat serverID:serverID scope:scope
        inspect:^(const weal_receive_request *candidate, NSDictionary *captureScope) {
            if (visited) { route = nil; return; }
            visited = YES;
            if (![scope isEqual:captureScope] || ![events.scope isEqual:scope] || ![events.target isSameProcess] ||
                !candidate || candidate->abi_version != 1 || candidate->struct_size != sizeof(*candidate) || !candidate->account ||
                ![scope[@"self_id"] isEqual:[NSString stringWithUTF8String:candidate->account]]) return;
            char bytes[2048]; // Only bounded routing IDs, timestamps and type labels.
            size_t length = 0;
            if (weal_mac_receive_original_header(candidate, chat.UTF8String, expected, bytes, sizeof(bytes), &length)
                != WEAL_RECEIVE_OK) return;
            NSData *data = [NSData dataWithBytes:bytes length:length];
            NSDictionary *header = [NSJSONSerialization JSONObjectWithData:data options:0 error:nullptr];
            route = incomingRoute(header, scope);
        }];
    return route;
}

static NSDictionary *replyToOriginal(id<WEALPersonalSource> source, SessionEvents *events,
                                     NSDictionary *scope, NSDictionary *args, BOOL quote) {
    NSString *chat = args[@"conversation_id"], *serverID = args[@"origin_server_id"];
    NSString *expectedAuthor = args[@"origin_sender_id"];
    NSString *text = args[@"text"], *taskID = args[@"task_id"];
    id quotedMedia = args[@"quoted_media_kind"], quotedCard = args[@"quoted_card_subtype"];
    auto chatID = weal::identifierBytes(chat);
    if ((!weal::person(chatID) && !weal::room(chatID)) || !validServerID(serverID) ||
        (expectedAuthor && (!weal::person(weal::identifierBytes(expectedAuthor)) ||
            [expectedAuthor isEqual:scope[@"self_id"]] || (weal::person(chatID) && ![expectedAuthor isEqual:chat]))) ||
        (quote ? ![serverID isEqual:args[@"server_id"]] : args[@"server_id"] != nil) ||
        (quotedMedia && (!quote || !expectedAuthor || !wealQuoteMediaType(quotedMedia))) ||
        (quotedCard && (!quote || !expectedAuthor || quotedMedia || !weal::person(chatID) || ![quotedCard isEqual:@57])) ||
        ![text isKindOfClass:NSString.class] || !text.length || text.length > 16000 ||
        (taskID && (![taskID isKindOfClass:NSString.class] || taskID.length != 36 ||
                    ![[NSUUID alloc] initWithUUIDString:taskID]))) return nil;
    NSArray *key = @[scope, chat, serverID];
    NSDictionary *route = [events.originals objectForKey:key];
    if (!route || (expectedAuthor && ![expectedAuthor isEqual:route[@"origin_sender_id"]])) {
        // A historical route header cannot stand in for a retained media or card original.
        if (quotedMedia || quotedCard) return nil;
        route = lookupOriginalRoute(source, events, scope, chat, serverID);
        if (![chat isEqual:route[@"conversation_id"]] || ![serverID isEqual:route[@"origin_server_id"]] ||
            (expectedAuthor && ![expectedAuthor isEqual:route[@"origin_sender_id"]])) return nil;
        @synchronized (events) {
            if (![events.scope isEqual:scope]) return nil;
            [events.originals setObject:route forKey:key];
        }
    }
    NSDictionary *details = currentIdentity(source, events, scope)[@"weal"];
    if (![details[quote ? @"native_quote" : @"scoped_text"] isEqual:@YES]) return nil;
    if (quotedMedia && (!offersMediaQuote(details, quotedMedia) || ![route[@"media_kind"] isEqual:quotedMedia] ||
        ![events.permissions[@"quote_media_kinds"] containsObject:quotedMedia] ||
        !wealMediaKindsAllow(events.permissions[@"attachment_kinds"], quotedMedia, route[@"file_name"]))) return nil;
    if (quotedCard && (![details[@"private_quote_cards"] isEqual:@YES] || ![route[@"card_subtype"] isEqual:quotedCard])) return nil;
    if (quote && ((route[@"media_kind"] && !quotedMedia) || (route[@"card_subtype"] && !quotedCard))) return nil;
    NSMutableDictionary *submission = [route mutableCopy];
    [submission removeObjectForKey:@"file_name"];
    [submission removeObjectForKey:@"media_kind"];
    [submission removeObjectForKey:@"card_subtype"];
    submission[@"text"] = text;
    if (taskID) submission[@"task_id"] = taskID;
    if (quote) submission[@"server_id"] = route[@"origin_server_id"];
    if (quotedMedia) submission[@"quoted_media_kind"] = quotedMedia;
    if (quotedCard) submission[@"quoted_card_subtype"] = quotedCard;
    return quote ? [source sendQuote:submission] : [source sendText:submission];
}

static void outputAsset(NSString *qid, NSData *asset) {
    NSMutableData *prefix = [NSMutableData dataWithLength:1];
    [prefix appendData:[qid dataUsingEncoding:NSASCIIStringEncoding]];
    output(prefix, asset);
}

static bool readOriginalMedia(id<WEALPersonalSource> source, SessionEvents *events,
                              NSDictionary *scope, NSString *qid, NSDictionary *args) {
    // The API allows five media requests and one voice transcription at once.
    if (events.mediaReads >= 6 || !events.supportsMediaLookup || !wealValidMediaRequest(args, scope) ||
        !wealMediaKindsAllow(events.permissions[@"attachment_kinds"], args[@"kind"], args[@"file_name"]))
        return packet(@{@"id":qid, @"error":@YES});
    events.mediaReads++;
    __block BOOL completed = NO;
    [source mediaForIncomingMessage:args completion:^(NSDictionary *asset) {
        @autoreleasepool {
            @synchronized (events) {
                if (completed) return;
                completed = YES;
            }
            NSDictionary *reply = [events.scope isEqual:scope] ? wealMediaReply(asset, args, scope) : nil;
            CFRunLoopRef main = CFRunLoopGetMain();
            CFRunLoopPerformBlock(main, kCFRunLoopDefaultMode, ^{
                events.mediaReads--;
                NSDictionary *details = reply ? currentIdentity(source, events, scope)[@"weal"] : nil;
                @synchronized (events) {
                    if (!reply || ![events.scope isEqual:scope] || !offersAttachment(details, args[@"kind"]) ||
                        !wealMediaKindsAllow(events.permissions[@"attachment_kinds"], args[@"kind"], args[@"file_name"])) {
                        packet(@{@"id":qid, @"error":@YES});
                        return;
                    }
                    if (packet(@{@"id":qid, @"asset":reply[@"descriptor"]})) outputAsset(qid, reply[@"bytes"]);
                    else packet(@{@"id":qid, @"error":@YES});
                }
            });
            CFRunLoopWakeUp(main);
        }
    }];
    return true;
}

static bool readDirectoryPage(id<WEALPersonalSource> source, SessionEvents *events,
                              NSDictionary *scope, NSString *qid, NSDictionary *request) {
    if (events.directoryRead) return packet(@{@"id":qid, @"error":@YES});
    events.directoryRead = YES;
    __block BOOL completed = NO;
    [source readContactPage:request completion:^(NSDictionary *result) {
        @synchronized (events) { if (completed) return; completed = YES; }
        CFRunLoopPerformBlock(CFRunLoopGetMain(), kCFRunLoopDefaultMode, ^{
            events.directoryRead = NO;
            BOOL valid = [result isKindOfClass:NSDictionary.class] && [result[@"scope"] isEqual:scope] &&
                directoryIdentity(source, events, scope);
            packet(valid ? @{@"id":qid, @"data":result} : @{@"id":qid, @"error":@YES});
        });
        CFRunLoopWakeUp(CFRunLoopGetMain());
    }];
    return true;
}

static bool readHistoryText(id<WEALPersonalSource> source, SessionEvents *events,
                            NSDictionary *scope, NSString *qid, NSDictionary *args) {
    if (events.historyRead || ![source respondsToSelector:@selector(historyText:completion:)])
        return packet(@{@"id":qid, @"error":@YES});
    events.historyRead = YES;
    __block BOOL completed = NO;
    [source historyText:args completion:^(NSDictionary *result) {
        @synchronized (events) { if (completed) return; completed = YES; }
        CFRunLoopPerformBlock(CFRunLoopGetMain(), kCFRunLoopDefaultMode, ^{
            events.historyRead = NO;
            NSDictionary *identity = currentIdentity(source, events, scope);
            BOOL valid = [identity[@"weal"][@"history_replay_v1"] isEqual:@YES] &&
                [events.permissions[@"recover_history"] isEqual:@YES] && [events.scope isEqual:scope] &&
                [result isKindOfClass:NSDictionary.class] && [scopeOf(result) isEqual:scope];
            packet(valid ? @{@"id":qid, @"data":result} : @{@"id":qid, @"error":@YES});
        });
        CFRunLoopWakeUp(CFRunLoopGetMain());
    }];
    return true;
}

static bool readHistoryInterval(id<WEALPersonalSource> source, SessionEvents *events,
                                NSDictionary *scope, NSString *qid, NSDictionary *args) {
    if (events.historyIntervalRequest || ![source respondsToSelector:@selector(historyIntervalPage:completion:)])
        return packet(@{@"id":qid, @"error":@YES});
    events.historyIntervalRequest = qid;
    __block BOOL completed = NO;
    [source historyIntervalPage:args completion:^(NSDictionary *result) {
        @synchronized (events) { if (completed) return; completed = YES; }
        CFRunLoopPerformBlock(CFRunLoopGetMain(), kCFRunLoopDefaultMode, ^{
            if (![events.historyIntervalRequest isEqual:qid]) return;
            NSDictionary *identity = currentIdentity(source, events, scope);
            @synchronized (events) {
                if (![events.historyIntervalRequest isEqual:qid]) return;
                events.historyIntervalRequest = nil;
                BOOL valid = [identity[@"weal"][@"history_interval_v1"] isEqual:@YES] &&
                    [events.permissions[@"recover_messages"] isEqual:@YES] && [events.scope isEqual:scope] &&
                    [result isKindOfClass:NSDictionary.class] && [scopeOf(result) isEqual:scope] &&
                    [result[@"complete"] isEqual:@NO] && [result[@"items"] isKindOfClass:NSArray.class];
                for (NSString *field in @[@"conversation_id", @"from_s", @"to_s", @"limit"])
                    if (![result[field] isEqual:args[field]]) valid = NO;
                if (!valid || !packet(@{@"id":qid, @"data":result})) packet(@{@"id":qid, @"error":@YES});
            }
        });
        CFRunLoopWakeUp(CFRunLoopGetMain());
    }];
    return true;
}

static bool dispatch(id<WEALPersonalSource> source, SessionEvents *events, NSDictionary *message) {
    if (![events.target isCurrent]) return false;
    NSString *qid = message[@"id"], *op = message[@"op"];
    NSDictionary *args = message[@"args"];
    if (![qid isKindOfClass:NSString.class] || qid.length != 36 ||
        ![[NSUUID alloc] initWithUUIDString:qid] || ![op isKindOfClass:NSString.class] ||
        ![args isKindOfClass:NSDictionary.class]) return false;
    NSDictionary *answer = nil;
    NSDictionary *replyScope = nil;
    if ([op isEqual:@"reset_connection"]) {
        [events clearSubscription];
        if (![source respondsToSelector:@selector(resetConnection)] || ![source resetConnection]) return false;
        events.loginEnded = NO;
        return packet(@{@"id":qid, @"data":@{@"reset":@YES, @"desktop_instance":events.target.instance}});
    }
    if ([op isEqual:@"get_status"]) answer = [source status];
    else if ([op isEqual:@"get_login_info"]) {
        replyScope = events.scope;
        answer = currentIdentity(source, events, replyScope);
    }
    else {
        NSDictionary *scope = scopeOf(args);
        if (![scope[@"desktop_instance"] isEqual:events.target.instance]) return false;
        replyScope = scope;
        if (scope && !events.scope && !events.loginEnded && [op isEqual:@"get_contacts"] &&
            ([source respondsToSelector:@selector(contactPage:)] || [source respondsToSelector:@selector(readContactPage:completion:)]) &&
            directoryIdentity(source, events, scope)) {
            NSMutableDictionary *directoryRequest = [@{@"scope":scope} mutableCopy];
            if (args[@"cursor"]) directoryRequest[@"cursor"] = args[@"cursor"];
            if ([source respondsToSelector:@selector(readContactPage:completion:)])
                return readDirectoryPage(source, events, scope, qid, directoryRequest);
            answer = [source contactPage:directoryRequest];
            if (![answer[@"scope"] isEqual:scope] || !directoryIdentity(source, events, scope)) answer = nil;
            return packet(answer ? @{@"id":qid, @"data":answer} : @{@"id":qid, @"error":@YES});
        } else if (scope && !events.scope && !events.loginEnded && [op isEqual:@"set_conversations"] &&
                   [source respondsToSelector:@selector(selectConversations:scope:)] && directoryIdentity(source, events, scope)) {
            if ([source selectConversations:args[@"conversations"] scope:scope] && directoryIdentity(source, events, scope))
                answer = @{@"scope":scope, @"selected":@YES};
            return packet(answer ? @{@"id":qid, @"data":answer} : @{@"id":qid, @"error":@YES});
        } else if (scope && [op isEqual:@"subscribe"] && !events.scope && !events.loginEnded) {
            NSDictionary *permissions = args[@"permissions"];
            if ([permissions isKindOfClass:NSDictionary.class] &&
                [permissions[@"text"] isKindOfClass:NSNumber.class] &&
                [permissions[@"quote"] isKindOfClass:NSNumber.class] &&
                [permissions[@"attachment_kinds"] isKindOfClass:NSArray.class]) {
                id requested = permissions[@"quote_media_kinds"] ?: @[];
                BOOL selection = [requested isKindOfClass:NSArray.class] && [requested count] <= 5 &&
                    (![requested count] || ([permissions[@"quote"] isEqual:@YES] &&
                     [requested isEqual:wealQuoteMediaSubset(requested, permissions[@"attachment_kinds"])]));
                id accountWide = permissions[@"account_scope"] ?: @NO;
                id interval = permissions[@"recover_messages"] ?: @NO;
                if (!selection || CFGetTypeID((__bridge CFTypeRef)accountWide) != CFBooleanGetTypeID() || CFGetTypeID((__bridge CFTypeRef)interval) != CFBooleanGetTypeID())
                    return packet(@{@"id":qid, @"error":@YES});
                [events beginSubscription:scope permissions:permissions];
                NSDictionary *identity = currentIdentity(source, events, scope);
                for (id kind in requested) if (!offersMediaQuote(identity[@"weal"], kind)) selection = NO;
                if ([permissions[@"recover_history"] boolValue] && ![identity[@"weal"][@"history_replay_v1"] isEqual:@YES]) selection = NO;
                if ([interval isEqual:@YES] && ![identity[@"weal"][@"history_interval_v1"] isEqual:@YES]) selection = NO;
                if ([permissions[@"sync_sent_text"] boolValue] && ![identity[@"weal"][@"sent_text_v1"] isEqual:@YES]) selection = NO;
                if ([permissions[@"sync_sent_messages"] boolValue] && ![identity[@"weal"][@"sent_messages_v1"] isEqual:@YES]) selection = NO;
                if (identity && selection &&
                    [source subscribe:scope permissions:permissions events:events] &&
                    currentIdentity(source, events, scope) && [events confirmSubscription:scope requestID:qid]) return true;
                [events clearSubscription];
                packet(@{@"id":qid, @"error":@YES});
                // A rejected source may still hold the callback object. Close
                // this host rather than reuse that subscription on another try.
                return false;
            }
        } else if (scope && [events.scope isEqual:scope]) {
            NSDictionary *details = currentIdentity(source, events, scope)[@"weal"];
            BOOL text = [events.permissions[@"text"] boolValue] && [details[@"scoped_text"] isEqual:@YES];
            BOOL quote = [events.permissions[@"quote"] boolValue] && [details[@"native_quote"] isEqual:@YES];
            if ([op isEqual:@"reply_text"] && text) answer = replyToOriginal(source, events, scope, args, NO);
            else if ([op isEqual:@"reply_quote"] && quote) answer = replyToOriginal(source, events, scope, args, YES);
            else if ([op isEqual:@"text"] && text && !args[@"origin_server_id"] && !args[@"origin_sender_id"] &&
                     !args[@"quoted_media_kind"] && !args[@"quoted_card_subtype"]) answer = [source sendText:args];
            else if ([op isEqual:@"quote"] && quote && !args[@"origin_server_id"] && !args[@"origin_sender_id"] &&
                     !args[@"quoted_media_kind"] && !args[@"quoted_card_subtype"]) answer = [source sendQuote:args];
            else if ([op isEqual:@"receipt"] && (text || quote) &&
                     [details[@"scoped_text"] isEqual:@YES] && [details[@"send_receipts"] isEqual:@YES]) {
                answer = [source receipt:args];
                NSDictionary *after = currentIdentity(source, events, scope)[@"weal"];
                if (![after[@"scoped_text"] isEqual:@YES] || ![after[@"send_receipts"] isEqual:@YES]) answer = nil;
            }
            else if ([op isEqual:@"history_text"] && [events.permissions[@"recover_history"] isEqual:@YES] &&
                     [details[@"history_replay_v1"] isEqual:@YES]) return readHistoryText(source, events, scope, qid, args);
            else if ([op isEqual:@"history_interval_page"] && [events.permissions[@"recover_messages"] isEqual:@YES] &&
                     [details[@"history_interval_v1"] isEqual:@YES]) return readHistoryInterval(source, events, scope, qid, args);
            else if ([op isEqual:@"history_interval_cancel"] && [events.permissions[@"recover_messages"] isEqual:@YES] &&
                     [events.historyIntervalRequest isEqual:args[@"request_id"]] &&
                     [source respondsToSelector:@selector(cancelHistoryInterval)]) {
                NSString *cancelled = events.historyIntervalRequest;
                events.historyIntervalRequest = nil;
                [source cancelHistoryInterval];
                if (cancelled && packet(@{@"id":cancelled, @"error":@YES})) answer = @{@"cancelled":@YES};
            }
            else if (([op isEqual:@"attachment"] || [op isEqual:@"native_media"]) &&
                     offersAttachment(details, args[@"kind"]) &&
                     [events.permissions[@"attachment_kinds"] containsObject:args[@"kind"] ?: NSNull.null]) {
                if ([op isEqual:@"native_media"]) return readOriginalMedia(source, events, scope, qid, args);
                NSData *asset = [source attachment:args];
                if ([asset isKindOfClass:NSData.class] && asset.length && asset.length <= assetLimit &&
                    offersAttachment(currentIdentity(source, events, scope)[@"weal"], args[@"kind"])) {
                    @synchronized (events) {
                        if ([events.scope isEqual:scope]) {
                            outputAsset(qid, asset);
                            return true;
                        }
                    }
                }
            }
        }
    }
    @synchronized (events) {
        if ((!replyScope || [events.scope isEqual:replyScope]) && [answer isKindOfClass:NSDictionary.class] &&
            packet(@{@"id":qid, @"data":answer})) return true;
        return packet(@{@"id":qid, @"error":@YES});
    }
}

// The main run loop serves both the command pipe and native callbacks. A
// partial IPC frame must not keep an idle chat subscription from receiving.
enum class ReadResult { complete, waiting, closed };
static ReadResult readPart(void *buffer, size_t length, size_t &used) {
    ssize_t count;
    do {
        count = read(STDIN_FILENO, static_cast<uint8_t *>(buffer) + used, length - used);
    } while (count < 0 && errno == EINTR);
    if (count < 0 && (errno == EAGAIN || errno == EWOULDBLOCK)) return ReadResult::waiting;
    if (count <= 0) return ReadResult::closed;
    used += static_cast<size_t>(count);
    return used == length ? ReadResult::complete : ReadResult::waiting;
}

@interface SessionInput : NSObject
@property(nonatomic, strong) id<WEALPersonalSource> source;
@property(nonatomic, strong) SessionEvents *events;
@property(nonatomic, readonly) BOOL stopped;
- (BOOL)readCommand;
- (void)stop;
@end

@implementation SessionInput {
    uint32_t _header;
    size_t _used;
    NSMutableData *_body;
}
- (BOOL)readCommand {
    if (self.stopped) return NO;
    if (!_body) {
        ReadResult header = readPart(&_header, sizeof(_header), _used);
        if (header != ReadResult::complete) return header == ReadResult::waiting;
        uint32_t length = ntohl(_header);
        if (!length || length > eventLimit) return NO;
        _body = [NSMutableData dataWithLength:length];
        _used = 0;
    }
    ReadResult body = readPart(_body.mutableBytes, _body.length, _used);
    if (body != ReadResult::complete) return body == ReadResult::waiting;
    NSDictionary *request = [NSJSONSerialization JSONObjectWithData:_body options:0 error:nullptr];
    _body = nil;
    _used = 0;
    return [request isKindOfClass:NSDictionary.class] && dispatch(self.source, self.events, request);
}
- (void)stop {
    _stopped = YES;
    [self.events clearSubscription];
    CFRunLoopStop(CFRunLoopGetMain());
}
@end

static void inputReady(CFFileDescriptorRef fd, CFOptionFlags, void *context) {
    @autoreleasepool {
        SessionInput *input = (__bridge SessionInput *)context;
        // At most one complete request per callback, even if the pipe contains a burst.
        if ([input readCommand]) CFFileDescriptorEnableCallBacks(fd, kCFFileDescriptorReadCallBack);
        else [input stop];
    }
}

static void serve(SessionInput *input) {
    int flags = fcntl(STDIN_FILENO, F_GETFL);
    if (flags == -1 || fcntl(STDIN_FILENO, F_SETFL, flags | O_NONBLOCK) == -1) return;
    CFFileDescriptorContext context = {0, (__bridge void *)input, NULL, NULL, NULL};
    CFFileDescriptorRef fd = CFFileDescriptorCreate(NULL, STDIN_FILENO, false, inputReady, &context);
    if (!fd) return;
    CFRunLoopSourceRef reader = CFFileDescriptorCreateRunLoopSource(NULL, fd, 0);
    if (reader) {
        CFRunLoopRef loop = CFRunLoopGetMain();
        CFRunLoopAddSource(loop, reader, kCFRunLoopDefaultMode);
        CFFileDescriptorEnableCallBacks(fd, kCFFileDescriptorReadCallBack);
        WEALDesktopTarget *target = input.events.target;
        NSNotificationCenter *center = NSWorkspace.sharedWorkspace.notificationCenter;
        id observer = [center addObserverForName:NSWorkspaceDidTerminateApplicationNotification object:nil
            queue:NSOperationQueue.mainQueue usingBlock:^(NSNotification *note) {
                NSRunningApplication *app = note.userInfo[NSWorkspaceApplicationKey];
                if ([target matchesApplication:app]) [input stop];
            }];
        NSMutableDictionary *ready = [@{@"state":@"ready", @"desktop_instance":target.instance} mutableCopy];
        NSString *recovery = [input.source respondsToSelector:@selector(recoveryDirectory)]
            ? [input.source recoveryDirectory] : nil;
        if (recovery) ready[@"recovery_directory"] = recovery;
        if ([target isCurrent] && packet(ready)) {
            while (!input.stopped) {
                @autoreleasepool {
                    if (CFRunLoopRunInMode(kCFRunLoopDefaultMode, 1.0e9, true) == kCFRunLoopRunFinished) break;
                }
            }
        }
        [center removeObserver:observer];
        CFRunLoopRemoveSource(loop, reader, kCFRunLoopDefaultMode);
        CFRelease(reader);
    }
    CFFileDescriptorInvalidate(fd);
    CFRelease(fd);
}

// One bounded configuration frame on inherited fd 3, never argv/environment.
// Absence of the explicit mode preserves the existing discovery-only startup.
static NSDictionary *approvedLaunchConfiguration(void) {
    NSMutableData *input = [NSMutableData new];
    NSTimeInterval deadline = NSProcessInfo.processInfo.systemUptime + 3;
    while (NSProcessInfo.processInfo.systemUptime < deadline) {
        pollfd fd = {3, POLLIN, 0};
        int result = poll(&fd, 1, 100);
        if (result < 0 && errno == EINTR) continue;
        if (result < 0 || fd.revents & (POLLERR | POLLNVAL)) break;
        if (!result) continue;
        uint8_t bytes[4096];
        ssize_t count = read(3, bytes, sizeof(bytes));
        if (count < 0 && errno == EINTR) continue;
        if (count <= 0) break;
        [input appendBytes:bytes length:static_cast<NSUInteger>(count)];
        if (input.length > 65540) break;
        if (input.length >= 4) {
            uint32_t size = 0; memcpy(&size, input.bytes, 4); size = ntohl(size);
            if (!size || size > 65536 || input.length > size + 4) break;
            if (input.length == size + 4) {
                close(3);
                id value = [NSJSONSerialization JSONObjectWithData:[input subdataWithRange:NSMakeRange(4, size)] options:0 error:nullptr];
                return [value isKindOfClass:NSDictionary.class] ? value : nil;
            }
        }
    }
    close(3);
    return nil;
}

int main(int argc, const char *argv[]) {
    signal(SIGPIPE, SIG_IGN);
    @autoreleasepool {
        NSString *reason = nil;
        WEALDesktopTarget *target = nil;
        id<WEALPersonalSource> source = nil;
        if (argc == 2 && strcmp(argv[1], "--approved-prepared-client") == 0) {
            NSDictionary *configuration = approvedLaunchConfiguration();
            if (configuration && WEALOpenApprovedPersonalSource)
                source = WEALOpenApprovedPersonalSource(configuration, &target, &reason);
        } else if (argc == 1) {
            target = [WEALDesktopTarget runningTargetWithError:&reason];
            if (!target) { packet(@{@"state":@"no_target", @"reason":reason ?: @"unknown"}); return 0; }
            source = WEALOpenPersonalSource(target);
        }
        if (!source || !target) { packet(@{@"state":@"unavailable", @"reason":reason ?: @"unsupported"}); return 0; }
        SessionEvents *events = [SessionEvents new];
        events.target = target;
        events.supportsMediaLookup = [source respondsToSelector:@selector(mediaForIncomingMessage:completion:)];
        SessionInput *input = [SessionInput new];
        input.events = events;
        input.source = source;
        serve(input);
        [events clearSubscription];
        [source close];
    }
    return 0;
}
