// Linked only by test_mac_session_capture.py, in place of both production factories.
#import "provider.h"
#include <array>
#include <cassert>
#include <cstring>
#include <ctime>

static NSString *const login = @"00000000-0000-4000-8000-000000000001";
static NSString *const nextLogin = @"00000000-0000-4000-8000-000000000002";

// An owned copy of a synthetic 270390 message. The reader disallows even a
// one-byte read of the text after the group sender's LF.
using Original = std::array<uint8_t, 0x148>;
static int readObject(void *context, uint64_t address, void *out, size_t size) {
    auto &bytes = *static_cast<Original *>(context);
    if (address < 0x1000) return 0;
    uint64_t offset = address - 0x1000;
    if (offset > bytes.size() || size > bytes.size() - offset) return 0;
    std::memcpy(out, bytes.data() + offset, size);
    return 1;
}
static int readOriginal(void *context, uint64_t address, void *out, size_t size) {
    if (address < 0x1147 && address >= 0x1000 && address - 0x1000 + size > 0x130 + std::strlen("member:\n")) return 0;
    return readObject(context, address, out, size);
}
static int readRouteOnly(void *context, uint64_t address, void *out, size_t size) {
    // A filtered object must not even request the ID, timestamp or inline body.
    assert(address >= 0x1000 && address <= 0x1048 && size <= 0x1048 - address);
    return readObject(context, address, out, size);
}
static void inlineString(Original &bytes, size_t offset, const char *value) {
    size_t size = std::strlen(value);
    assert(size <= 22);
    std::memcpy(bytes.data() + offset, value, size);
    bytes[offset + 23] = static_cast<uint8_t>(size);
}

static weal_receive_request rawObject(Original &bytes, const char *chat, const char *recipient, const char *body,
                                      uint64_t messageID, uint32_t created, weal_read_bytes reader) {
    const uint64_t imageBase = 0x100000000, vtable = imageBase + 0x9799028;
    const uint32_t type = 1;
    std::memcpy(bytes.data(), &vtable, sizeof(vtable));
    std::memcpy(bytes.data() + 0x0c, &type, sizeof(type));
    std::memcpy(bytes.data() + 0xf8, &messageID, sizeof(messageID));
    std::memcpy(bytes.data() + 0x114, &created, sizeof(created));
    inlineString(bytes, 0x18, chat);
    inlineString(bytes, 0x30, recipient);
    inlineString(bytes, 0x130, body);
    return {1, sizeof(weal_receive_request), "arm64",
        "9beeba8587f6b342a459e7e583d662859da2a701268787967f849f17dfc00596", "270390", 0,
        imageBase, 0x1000, 1, created, "fixture_self", reader, &bytes};
}

@implementation WEALDesktopTarget
+ (instancetype)runningTargetWithError:(NSString **)reason { (void)reason; return [self new]; }
- (pid_t)pid { return 787; }
- (NSDictionary *)instance { return @{@"pid":@(self.pid), @"started_us":@1000}; }
- (BOOL)isSameProcess { return YES; }
- (BOOL)isCurrent { return YES; }
- (BOOL)matchesApplication:(NSRunningApplication *)app { (void)app; return NO; }
@end

@interface FixtureSource : NSObject <WEALPersonalSource>
@property(nonatomic, strong) WEALDesktopTarget *target;
@property(nonatomic) BOOL switched;
@property(nonatomic, strong) NSMutableDictionary<NSArray *, NSString *> *authors;
@property(nonatomic, strong) NSMutableArray *delivered;
@property(nonatomic, copy) void (^delayedInterval)(void);
@end

@implementation FixtureSource
- (NSDictionary *)loginInfo {
    NSString *mode = NSProcessInfo.processInfo.environment[@"WEAL_CAPTURE_FIXTURE"];
    if ([mode hasPrefix:@"sent-"])
        return @{@"user_id":@"fixture_self", @"weal":@{@"version":@1, @"desktop_instance":self.target.instance,
            @"login_session_id":login, @"scoped_text":@YES, @"native_quote":@YES, @"sent_text_v1":@YES}};
    if ([mode hasPrefix:@"history-"])
        return @{@"user_id":@"fixture_self", @"weal":@{@"version":@1, @"desktop_instance":self.target.instance,
            @"login_session_id":login, @"scoped_text":@YES, @"native_quote":@YES, @"history_replay_v1":@YES}};
    if ([mode hasPrefix:@"interval-"])
        return @{@"user_id":@"fixture_self", @"weal":@{@"version":@1, @"desktop_instance":self.target.instance,
            @"login_session_id":self.switched ? nextLogin : login, @"scoped_text":@YES, @"native_quote":@YES,
            @"history_replay_v1":@YES, @"history_interval_v1":@YES}};
    if ([mode isEqual:@"private-card-quote"])
        return @{@"user_id":@"fixture_self", @"weal":@{@"version":@1, @"desktop_instance":self.target.instance,
            @"login_session_id":login, @"scoped_text":@YES, @"native_quote":@YES, @"private_quote_cards":@YES}};
    if ([mode isEqual:@"media-quotes"])
        return @{@"user_id":@"fixture_self", @"weal":@{@"version":@1, @"desktop_instance":self.target.instance,
            @"login_session_id":login, @"scoped_text":@YES, @"native_quote":@YES, @"read_attachments":@YES,
            @"attachment_kinds":@[@"image",@"voice",@"video",@"emoticon",@"file"],
            @"quote_media_kinds":@[@"image",@"voice",@"video",@"emoticon",@"file"]}};
    return @{@"user_id":@"fixture_self", @"weal":@{@"version":@1, @"desktop_instance":self.target.instance,
        @"login_session_id":self.switched ? nextLogin : login, @"scoped_text":@YES, @"native_quote":@YES}};
}
- (NSDictionary *)status { return @{@"online":@YES}; }
- (BOOL)subscribe:(NSDictionary *)scope permissions:(NSDictionary *)permissions events:(id<WEALPersonalEvents>)events {
    NSString *mode = NSProcessInfo.processInfo.environment[@"WEAL_CAPTURE_FIXTURE"];
    if ([mode hasPrefix:@"sent-"]) {
        BOOL allowed = [mode isEqual:@"sent-allowed"];
        assert([permissions[@"sync_sent_text"] isEqual:@(allowed)]);
        NSDictionary *sent = @{@"post_type":@"weal_sent_text", @"self_id":@"fixture_self", @"sender_id":@"fixture_self",
            @"conversation_id":@"fixture_peer", @"server_id":@"18446744073709551615", @"time_ms":@1700000001000LL,
            @"text":@"owned outgoing text"};
        NSMutableDictionary *foreign = [sent mutableCopy];
        foreign[@"sender_id"] = @"fixture_peer";
        assert(![events receiveEvent:foreign scope:scope]);
        assert([events receiveEvent:sent scope:scope] == allowed);
        return YES;
    }
    if ([mode hasPrefix:@"history-"]) {
        assert([permissions[@"recover_history"] isEqual:@([mode isEqual:@"history-allowed"])]);
        return YES;
    }
    if ([mode hasPrefix:@"interval-"]) {
        assert([permissions[@"recover_messages"] isEqual:@(![mode isEqual:@"interval-denied"])]);
        assert([permissions[@"recover_history"] isEqual:@YES]);
        return YES;
    }
    if ([mode isEqual:@"private-card-quote"]) {
        NSMutableDictionary *event = [scope mutableCopy];
        [event addEntriesFromDictionary:@{@"post_type":@"message", @"message_type":@"private", @"native_type":@49,
            @"native_subtype":@57, @"message_id":@"18446744073709551615", @"time":@1700000000,
            @"user_id":@"fixture_peer", @"from_wxid":@"fixture_peer", @"to_wxid":@"fixture_self",
            @"sender_wxid":@"fixture_peer", @"message":@[@{@"type":@"weal_text_quote",
                @"data":@{@"server_id":@"18446744073709551614", @"text":@"owned outer", @"quoted_text":@"owned inner"}}]}];
        return [events receiveEvent:event scope:scope];
    }
    if ([mode isEqual:@"media-quotes"]) {
        unsigned index = 0;
        for (NSNumber *type in @[@3,@34,@43,@47,@49]) {
            NSMutableDictionary *header = [scope mutableCopy];
            [header addEntriesFromDictionary:@{@"native_type":type, @"message_id":[@(101+index++) stringValue],
                @"time":@1700000000, @"from_wxid":@"fixture_peer", @"to_wxid":@"fixture_self",
                @"sender_wxid":@"fixture_peer"}];
            if ([type isEqual:@49]) { header[@"native_subtype"] = @6; header[@"file_name"] = @"fixture.pdf"; }
            if (![events receiveMediaHeader:header scope:scope]) return NO;
        }
        return YES;
    }
    if ([mode isEqual:@"raw-feed"]) {
        self.authors = [NSMutableDictionary new];
        self.delivered = [NSMutableArray new];
        NSSet *chats = [NSSet setWithObjects:@"fixture_b", @"room@chatroom", nil];
        auto deliver = [&](const char *chat, const char *recipient, const char *body, const char *sender,
                           uint64_t messageID, weal_read_bytes reader) {
            Original bytes{};
            auto raw = rawObject(bytes, chat, recipient, body, messageID, static_cast<uint32_t>(std::time(nullptr)), reader);
            self.authors[@[@(chat), [@(messageID) stringValue]]] = @(sender);
            return [events receiveObject:&raw scope:scope msgsource:@"<msgsource><atuserlist>fixture_self</atuserlist></msgsource>"
                       allowConversation:^BOOL(NSString *candidate) { return [chats containsObject:candidate]; }];
        };
        if (deliver("fixture_a", "fixture_self", "excluded", "fixture_a", 3, readRouteOnly) ||
            deliver("fixture_b", "old_account", "excluded", "fixture_b", 4, readRouteOnly)) return NO;
        return deliver("fixture_b", "fixture_self", "same text", "fixture_b", UINT64_MAX, readObject) &&
               deliver("room@chatroom", "fixture_self", "member_one:\nsame text", "member_one", UINT64_MAX, readObject) &&
               deliver("room@chatroom", "fixture_self", "member_two:\nsame text", "member_two", UINT64_MAX - 1, readObject);
    }
    NSString *body = @"fixture message";
    NSUInteger count = 1;
    if ([mode isEqual:@"count-limit"]) count = 128;
    if ([mode isEqual:@"count-overflow"]) count = 129;
    if ([mode isEqual:@"byte-overflow"]) {
        count = 10;
        body = [@"x" stringByPaddingToLength:220000 withString:@"x" startingAtIndex:0];
    }
    NSMutableDictionary *event = [@{@"post_type":@"message", @"message_type":@"private", @"self_id":@"fixture_self",
        @"user_id":@"fixture_peer", @"time":@1700000000, @"message":@[@{@"type":@"text", @"data":@{@"text":body}}]} mutableCopy];
    for (NSUInteger n = 0; n < count; ++n) {
        event[@"message_id"] = [@(n+1) stringValue];
        [events receiveEvent:event scope:scope];
    }
    if ([mode isEqual:@"accepted"]) {
        event[@"message_id"] = @"2";
        event[@"login_session_id"] = nextLogin;
        [events receiveEvent:event scope:scope];
        event[@"login_session_id"] = login;
        event[@"desktop_instance"] = @{@"pid":@787, @"started_us":@1001};
        [events receiveEvent:event scope:scope];
        event[@"desktop_instance"] = self.target.instance;
        event[@"message_id"] = @"3";
        [events receiveEvent:event scope:scope];
        event[@"message_id"] = @"4";
        event[@"message"] = [NSData data]; // Cannot be transmitted or retained as a reply destination.
        [events receiveEvent:event scope:scope];
        NSMutableDictionary *header = [@{@"native_type":@3, @"message_id":@"5", @"time":@1700000000,
            @"from_wxid":@"fixture_peer", @"to_wxid":@"fixture_self", @"sender_wxid":@"fixture_peer"} mutableCopy];
        for (NSString *key in @[@"self_id", @"login_session_id", @"desktop_instance"]) {
            header[key] = NSNull.null;
            [events receiveMediaHeader:header scope:scope];
            [header removeObjectForKey:key];
        }
        header[@"message_id"] = @"6";
        [events receiveMediaHeader:header scope:scope];
        event[@"message"] = @[@{@"type":@"text", @"data":@{@"text":body}}];
        event[@"message_type"] = @"group";
        event[@"group_id"] = @"fixture_peer";
        event[@"message_id"] = @"7";
        [events receiveEvent:event scope:scope];
        event[@"group_id"] = @"fixture_room@chatroom";
        event[@"message_id"] = @"8";
        [events receiveEvent:event scope:scope];
    }
    self.switched = [mode isEqual:@"relogin"];
    return ![mode isEqual:@"rejected"];
}
- (void)inspectIncomingObjectInConversation:(NSString *)chat serverID:(NSString *)serverID scope:(NSDictionary *)scope
                                     inspect:(void (NS_NOESCAPE ^)(const weal_receive_request *, NSDictionary *))inspect {
    (void)chat; (void)serverID; (void)scope;
    NSString *mode = NSProcessInfo.processInfo.environment[@"WEAL_CAPTURE_FIXTURE"];
    if (![mode hasPrefix:@"raw-original"]) return;
    // The candidate and its capture identity are independent of the requested destination.
    Original bytes{};
    auto raw = rawObject(bytes, "room@chatroom", "fixture_self", "member:\nfixture", UINT64_MAX, 1700000000, readOriginal);
    raw.now_seconds += 600;
    NSString *captureLogin = [mode isEqual:@"raw-original-old-login"] ? nextLogin : login;
    NSDictionary *captured = @{@"self_id":@"fixture_self", @"login_session_id":captureLogin, @"desktop_instance":self.target.instance};
    inspect(&raw, captured);
    if ([mode isEqual:@"raw-original-ambiguous"]) inspect(&raw, captured);
}
- (NSDictionary *)deliver:(NSDictionary *)request quote:(BOOL)quote {
    NSString *chat = request[@"conversation_id"], *origin = request[@"origin_server_id"];
    NSMutableDictionary *answer = [@{@"origin":origin, @"destination":chat} mutableCopy];
    if (quote) answer[@"quoted"] = request[@"server_id"];
    if (quote && request[@"quoted_media_kind"]) answer[@"media_kind"] = request[@"quoted_media_kind"];
    if (quote && request[@"quoted_card_subtype"]) answer[@"quoted_card_subtype"] = request[@"quoted_card_subtype"];
    if (self.authors) {
        NSString *author = self.authors[@[chat, origin]];
        if (![author isEqual:request[@"origin_sender_id"]] || (quote && ![origin isEqual:answer[@"quoted"]]) ||
            ![request[@"self_id"] isEqual:@"fixture_self"] || ![request[@"login_session_id"] isEqual:login] ||
            self.switched || ![request[@"desktop_instance"] isEqual:self.target.instance]) return nil;
        answer[@"author"] = author;
        [self.delivered addObject:@{@"route":answer, @"text":request[@"text"]}];
        NSString *sink = NSProcessInfo.processInfo.environment[@"WEAL_CAPTURE_SINK"];
        if (sink) {
            NSData *snapshot = [NSJSONSerialization dataWithJSONObject:self.delivered options:0 error:nullptr];
            if (![snapshot writeToFile:sink atomically:YES]) return nil;
        }
    }
    return answer;
}
- (NSDictionary *)sendText:(NSDictionary *)request { return [self deliver:request quote:NO]; }
- (NSDictionary *)sendQuote:(NSDictionary *)request { return [self deliver:request quote:YES]; }
- (NSDictionary *)receipt:(NSDictionary *)request { (void)request; return nil; }
- (NSData *)attachment:(NSDictionary *)request { (void)request; return nil; }
- (void)mediaForIncomingMessage:(NSDictionary *)request completion:(void (^)(NSDictionary *))completion {
    (void)request; completion(nil);
}
- (void)historyText:(NSDictionary *)request completion:(void (^)(NSDictionary *))completion {
    assert([NSProcessInfo.processInfo.environment[@"WEAL_CAPTURE_FIXTURE"] isEqual:@"history-allowed"]);
    NSString *server = @"18446744073709551615";
    assert([request[@"self_id"] isEqual:@"fixture_self"] && [request[@"login_session_id"] isEqual:login] &&
        [request[@"desktop_instance"] isEqual:self.target.instance]);
    assert([request[@"conversation_ids"] isEqual:@[@"fixture_peer"]] &&
        [request[@"anchors"] isEqual:@{@"fixture_peer":server}] && [request[@"limit"] isEqual:@64] &&
        [request[@"from_ms"] isEqual:@1700000000000LL] && [request[@"to_ms"] isEqual:@1700000002000LL]);
    NSDictionary *row = @{@"conversation_id":@"fixture_peer", @"sender_id":@"fixture_peer", @"server_id":server,
        @"time_ms":@1700000001000LL, @"text":@"owned offline history"};
    NSDictionary *result = @{@"self_id":@"fixture_self", @"login_session_id":login, @"desktop_instance":self.target.instance,
        @"from_ms":request[@"from_ms"], @"to_ms":request[@"to_ms"], @"rows":@[row], @"complete":@NO};
    [NSTimer scheduledTimerWithTimeInterval:0.02 repeats:NO block:^(NSTimer *) { completion(result); }];
}
- (void)historyIntervalPage:(NSDictionary *)request completion:(void (^)(NSDictionary *))completion {
    NSString *mode = NSProcessInfo.processInfo.environment[@"WEAL_CAPTURE_FIXTURE"];
    assert([mode hasPrefix:@"interval-"] && ![mode isEqual:@"interval-denied"]);
    assert([request[@"self_id"] isEqual:@"fixture_self"] && [request[@"login_session_id"] isEqual:login] &&
        [request[@"desktop_instance"] isEqual:self.target.instance] && [request[@"conversation_id"] isEqual:@"fixture_peer"] &&
        [request[@"from_s"] isEqual:@1700000000] && [request[@"to_s"] isEqual:@1700000009] && [request[@"limit"] isEqual:@2]);
    NSDictionary *item = @{@"conversation":@"fixture_peer", @"created_at":@1700000008, @"local_id":@17,
        @"server_id":@"18446744073709551615", @"native_type":@43, @"direction":@"outgoing", @"content_omitted":@YES};
    NSMutableDictionary *page = [request mutableCopy];
    [page addEntriesFromDictionary:@{@"items":@[item], @"native_count":@1, @"complete":@NO,
        @"next":@{@"created_at":@1700000008, @"sort_id":@"18446744073709551615", @"local_id":@17}}];
    if ([mode isEqual:@"interval-cancelled"]) {
        self.delayedInterval = ^{ completion(page); };
    } else [NSTimer scheduledTimerWithTimeInterval:0.02 repeats:NO block:^(NSTimer *) {
        if ([mode isEqual:@"interval-stale"]) self.switched = YES;
        completion(page);
    }];
}
- (void)cancelHistoryInterval {
    void (^late)(void) = self.delayedInterval;
    self.delayedInterval = nil;
    assert(late);
    late();
}
- (void)readContactPage:(NSDictionary *)request completion:(void (^)(NSDictionary *))completion {
    NSString *mode = NSProcessInfo.processInfo.environment[@"WEAL_CAPTURE_FIXTURE"];
    assert([mode hasPrefix:@"contacts-"] && !request[@"cursor"]);
    NSDictionary *scope = request[@"scope"];
    assert([scope[@"self_id"] isEqual:@"fixture_self"] && [scope[@"login_session_id"] isEqual:login] &&
        [scope[@"desktop_instance"] isEqual:self.target.instance]);
    NSDictionary *page = @{@"scope":scope, @"source":@"native_local_database", @"complete":@YES,
        @"entries":@[@{@"id":@"fixture_peer", @"kind":@"private", @"nickname":@"自有联系人"}]};
    [NSTimer scheduledTimerWithTimeInterval:0.02 repeats:NO block:^(NSTimer *) {
        if ([mode isEqual:@"contacts-stale"]) self.switched = YES;
        completion(page);
    }];
}
- (void)close {}
@end

id<WEALPersonalSource> WEALOpenPersonalSource(WEALDesktopTarget *target) {
    FixtureSource *source = [FixtureSource new];
    source.target = target;
    return source;
}

id<WEALPersonalSource> WEALOpenApprovedPersonalSource(NSDictionary *configuration,
    WEALDesktopTarget **target, NSString **reason) {
    (void)configuration; (void)target; (void)reason;
    std::abort(); // This fixture must never prepare, launch, or connect a client.
}
