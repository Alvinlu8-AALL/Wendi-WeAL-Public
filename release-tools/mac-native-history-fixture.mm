#import "../weal/native/macos/capture/history.h"
#include <cstdio>
#include <cstdlib>

namespace {
unsigned checks = 0;
constexpr uint64_t epoch = 1700000000;
NSString *const account = @"wxid_fixture_self";
NSString *const peer = @"wxid_fixture_peer";
NSString *const room = @"fixture@chatroom";
NSString *const member = @"wxid_fixture_member";
NSString *const maximumID = @"18446744073709551615";

void expect(bool condition, const char *reason) {
    ++checks;
    if (!condition) { std::fprintf(stderr, "%s\n", reason); std::abort(); }
}

NSDictionary *message(NSString *chat, NSString *sender, NSString *server, uint64_t at,
                       NSString *body, NSNumber *type = @1) {
    return @{@"conversation":chat, @"chat_user":sender, @"server_id":server, @"created_at":@(at),
             @"content":body, @"native_type":type};
}

NSMutableDictionary *request(NSDictionary *scope, NSArray *chats, NSUInteger limit = 64) {
    NSMutableDictionary *args = [scope mutableCopy];
    NSMutableDictionary *anchors = [NSMutableDictionary new];
    for (NSString *chat in chats) anchors[chat] = maximumID;
    [args addEntriesFromDictionary:@{@"from_ms":@((epoch + 1) * 1000), @"to_ms":@((epoch + 5) * 1000),
        @"conversation_ids":chats, @"anchors":anchors, @"limit":@(limit)}];
    return args;
}

NSDictionary *poll(WEALCaptureHistory *history, NSDictionary *token) {
    return [history command:@"history_poll" arguments:token];
}
}

@interface HistoryReaderFixture : NSObject
@property(nonatomic, strong) NSMutableArray<NSDictionary *> *calls;
@property(nonatomic, copy) WEALNativeAccountJobCompletion pending;
- (void)complete:(NSString *)chat messages:(NSArray *)messages;
@end

@implementation HistoryReaderFixture
- (void)complete:(NSString *)chat messages:(NSArray *)messages {
    WEALNativeAccountJobCompletion callback = self.pending;
    self.pending = nil;
    expect(callback != nil, "owned history reader has a pending callback");
    callback(@{@"conversation":chat, @"messages":messages}, nil);
}
@end

int main() { @autoreleasepool {
    NSDictionary *scope = @{@"self_id":account, @"desktop_instance":@{@"pid":@740, @"started_us":@1000},
        @"login_session_id":@"00000000-0000-4000-8000-000000000001"};
    HistoryReaderFixture *fixture = [HistoryReaderFixture new];
    fixture.calls = [NSMutableArray new];
    __block BOOL authorized = YES;
    WEALCaptureHistory *history = [[WEALCaptureHistory alloc] initWithScope:scope
        conversations:[NSSet setWithArray:@[peer,room]] authorize:^BOOL { return authorized; }
        reader:^BOOL(NSDictionary *actual, NSString *chat, uint64_t anchor, WEALNativeAccountJobCompletion done) {
            expect([actual isEqual:scope] && anchor == UINT64_MAX && !fixture.pending,
                "reader takes the exact selected login and uint64 anchor");
            [fixture.calls addObject:@{@"chat":chat, @"anchor":@(anchor)}];
            fixture.pending = done;
            return YES;
        }];
    expect(history != nil, "owned history job initialization");
    NSMutableDictionary *bad = request(scope, @[peer]); bad[@"limit"] = @65;
    expect([history command:@"history_begin" arguments:bad] == nil, "above-range row request is rejected");
    bad = request(scope, @[peer]); bad[@"to_ms"] = @((epoch + 302) * 1000);
    expect([history command:@"history_begin" arguments:bad] == nil, "above-range time window is rejected");
    bad = request(scope, @[peer]); bad[@"anchors"] = @{peer:@"18446744073709551616"};
    expect([history command:@"history_begin" arguments:bad] == nil, "out-of-range uint64 anchor is rejected");
    expect([history command:@"history_begin" arguments:request(scope, @[@"excluded@chatroom"])] == nil &&
        fixture.calls.count == 0, "chat grant checked before asking the reader");

    NSDictionary *args = request(scope, @[peer,room]);
    NSDictionary *token = [history command:@"history_begin" arguments:args];
    expect(token[@"history_id"] != nil && [poll(history, token)[@"state"] isEqual:@"pending"], "begin and poll while pending");
    expect([history command:@"history_begin" arguments:args] == nil, "only one history job can be in flight");
    expect([fixture.calls.firstObject[@"chat"] isEqual:peer], "private chat read first");
    [fixture complete:peer messages:@[
        message(peer, peer, @"21", epoch, @"before"),
        message(peer, peer, maximumID, epoch + 1, @"first boundary"),
        message(peer, account, @"22", epoch + 2, @"owned sent"),
        message(peer, peer, @"23", epoch + 3, @"media is never returned", @3),
        message(peer, peer, @"24", epoch + 4, @" \n"),
        message(peer, peer, maximumID, epoch + 4, @"duplicate never replaces first"),
        message(peer, peer, @"25", epoch + 5, @"end is exclusive"),
    ]];
    expect([fixture.calls.lastObject[@"chat"] isEqual:room] && [poll(history, token)[@"state"] isEqual:@"pending"],
        "second chat awaits a separate owned reader completion");
    [fixture complete:room messages:@[message(room, member, maximumID, epoch + 4,
        @"wxid_fixture_member:\nwxid_fixture_member:\n群消息")]];
    NSDictionary *ready = poll(history, token), *data = ready[@"data"];
    expect([ready[@"state"] isEqual:@"ready"] && [data[@"complete"] isEqual:@NO], "successful near-anchor results are partial");
    expect([data[@"from_ms"] isEqual:args[@"from_ms"]] && [data[@"to_ms"] isEqual:args[@"to_ms"]] &&
        [data[@"login_session_id"] isEqual:scope[@"login_session_id"]], "result retains exact inquiry scope and boundaries");
    NSArray *recovered = data[@"rows"];
    expect([recovered isEqual:@[
        @{@"conversation_id":peer,@"sender_id":peer,@"server_id":maximumID,@"time_ms":@((epoch+1)*1000),@"text":@"first boundary"},
        @{@"conversation_id":peer,@"sender_id":account,@"server_id":@"22",@"time_ms":@((epoch+2)*1000),@"text":@"owned sent"},
        @{@"conversation_id":room,@"sender_id":member,@"server_id":maximumID,@"time_ms":@((epoch+4)*1000),
          @"text":@"wxid_fixture_member:\n群消息"}
    ]], "exact uint64 string, text only, time filters, direction, and once-stripped group sender");
    expect(poll(history, token) == nil, "ready job is delivered only once");

    NSMutableArray *batch = [NSMutableArray new];
    for (unsigned index = 1; index <= 70; ++index)
        [batch addObject:message(peer, peer, @(index).stringValue, epoch + 3, @"short")];
    token = [history command:@"history_begin" arguments:request(scope, @[peer])];
    [fixture complete:peer messages:batch];
    data = poll(history, token)[@"data"];
    expect([data[@"rows"] count] == 64 && [data[@"complete"] isEqual:@NO], "64-record cap remains partial");
    [batch removeAllObjects];
    NSString *longText = [@"" stringByPaddingToLength:16384 withString:@"a" startingAtIndex:0];
    for (unsigned index = 1; index <= 12; ++index)
        [batch addObject:message(peer, peer, @(index).stringValue, epoch + 3, longText)];
    token = [history command:@"history_begin" arguments:request(scope, @[peer])];
    [fixture complete:peer messages:batch];
    data = poll(history, token)[@"data"];
    NSUInteger bytes = 0;
    for (NSDictionary *row in data[@"rows"]) bytes += [NSJSONSerialization dataWithJSONObject:row options:0 error:nullptr].length;
    expect([data[@"rows"] count] == 10 && bytes <= 170 * 1024 && [data[@"complete"] isEqual:@NO], "170 KiB row budget remains partial");

    token = [history command:@"history_begin" arguments:request(scope, @[peer])];
    expect([[history command:@"history_cancel" arguments:token][@"cancelled"] isEqual:@YES], "explicit cancellation acknowledged");
    [fixture complete:peer messages:@[batch[0]]];
    expect(poll(history, token) == nil, "late reader cannot repopulate a cancelled job");
    token = [history command:@"history_begin" arguments:request(scope, @[peer])];
    authorized = NO;
    [history expire];
    [fixture complete:peer messages:@[batch[0]]];
    expect(poll(history, token) == nil && [history command:@"history_begin" arguments:args] == nil,
        "revocation withholds body and prevents new jobs");
    [history close];
    authorized = YES;
    __block WEALNativeAccountJobCompletion intervalDone;
    __block NSDictionary *intervalCursor;
    WEALCaptureHistoryInterval *interval = [[WEALCaptureHistoryInterval alloc] initWithScope:scope
        conversations:[NSSet setWithObject:room] authorize:^BOOL { return authorized; }
        reader:^BOOL(NSDictionary *actual, NSString *chat, uint32_t from, uint32_t to, uint32_t limit,
                     NSDictionary *cursor, WEALNativeAccountJobCompletion done) {
            expect([actual isEqual:scope] && [chat isEqual:room] && from == epoch && to == epoch + 86400 && limit == 8,
                "the interval reader receives only the authorized chat and explicit time range");
            intervalCursor = cursor; intervalDone = done; return YES;
        }];
    NSMutableDictionary *wide = [scope mutableCopy];
    [wide addEntriesFromDictionary:@{@"conversation_id":peer, @"from_s":@(epoch), @"to_s":@(epoch+86400), @"limit":@8}];
    expect([interval command:@"interval_begin" arguments:wide] == nil && !intervalDone, "unselected interval chat does not read");
    wide[@"conversation_id"] = room;
    NSDictionary *next = @{@"created_at":@(epoch+19), @"sort_id":maximumID, @"local_id":@55};
    NSDictionary *item = @{@"conversation":room, @"native_type":@43, @"local_id":@55,
        @"direction":@"outgoing", @"created_at":@(epoch+19), @"content_omitted":@YES};
    NSDictionary *nativePage = @{@"scope":scope, @"conversation":room, @"from_s":@(epoch), @"to_s":@(epoch+86400),
        @"messages":@[item], @"native_count":@1, @"next":next, @"complete":@NO};
    token = [interval command:@"interval_begin" arguments:wide];
    expect([token[@"interval_id"] isKindOfClass:NSString.class] && !intervalCursor &&
        [[interval command:@"interval_poll" arguments:token][@"state"] isEqual:@"pending"], "interval begin returns a pending handle");
    intervalDone(nativePage, nil);
    data = [interval command:@"interval_poll" arguments:token][@"data"];
    expect([data[@"items"] isEqual:@[item]] && [data[@"next"] isEqual:next] && [data[@"complete"] isEqual:@NO] &&
        [data[@"login_session_id"] isEqual:scope[@"login_session_id"]], "interval retains native row, exact cursor and partial status");
    expect([interval command:@"interval_poll" arguments:token] == nil, "ready interval is consumed once");
    wide[@"cursor"] = next;
    token = [interval command:@"interval_begin" arguments:wide];
    expect([intervalCursor isEqual:next], "interval sends the retained cursor to its reader");
    expect([[interval command:@"interval_cancel" arguments:token][@"cancelled"] isEqual:@YES], "interval cancellation acknowledges its own handle");
    intervalDone(nativePage, nil);
    expect([interval command:@"interval_poll" arguments:token] == nil, "late interval result cannot survive cancellation");
    token = [interval command:@"interval_begin" arguments:wide];
    authorized = NO;
    intervalDone(nativePage, nil);
    expect([interval command:@"interval_poll" arguments:token] == nil && [interval command:@"interval_begin" arguments:wide] == nil,
        "revoking interval permission discards a pending page and blocks new reads");
    std::printf("{\"checks\":%u,\"owned_reader\":true,\"wechat_loaded\":false,\"live_events\":0}\n", checks);
    return 0;
} }
