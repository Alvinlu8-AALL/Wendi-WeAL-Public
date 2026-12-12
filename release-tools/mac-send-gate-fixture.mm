// Offline unit scenarios: no client discovery, account reads or native WeChat.
#import "../weal/native/macos/capture/send_gate.h"
#include <cassert>

@interface GateSender : NSObject <WEALCaptureNativeSender>
@property(nonatomic) NSUInteger submissions;
@property(nonatomic) NSUInteger lookups;
@property(nonatomic, copy) void (^beforeCommit)(void);
@property(nonatomic, copy) void (^duringCommit)(void);
@end
@implementation GateSender
- (NSDictionary *)capabilities {
    if (_beforeCommit) _beforeCommit();
    return @{@"text":@YES, @"quote":@YES};
}
- (NSDictionary *)submit:(NSDictionary *)command {
    (void)command;
    _submissions++;
    if (_duringCommit) _duringCommit();
    return nil; // Lost/unknown acknowledgement; no fabricated receipt.
}
- (NSDictionary *)receipt:(NSDictionary *)command { (void)command; _lookups++; return nil; }
@end

int main(void) {
    @autoreleasepool {
        NSDictionary *first = @{@"self_id":@"fixture_self", @"login_session_id":@"00000000-0000-4000-8000-000000000001",
                                @"desktop_instance":@{@"pid":@1, @"started_us":@1}};
        NSMutableDictionary *changed = [first mutableCopy];
        changed[@"login_session_id"] = @"00000000-0000-4000-8000-000000000002";
        NSDictionary *second = [changed copy];
        __block NSDictionary *observed = first;
        auto snapshot = ^NSDictionary * { return observed; };
        GateSender *native = [GateSender new];
        WEALCaptureSendGate *gate = [[WEALCaptureSendGate alloc] initWithSender:native snapshot:snapshot];
        auto command = ^NSDictionary *(NSDictionary *scope) {
            NSMutableDictionary *result = [scope mutableCopy];
            [result addEntriesFromDictionary:@{@"task_id":NSUUID.UUID.UUIDString.lowercaseString,
                @"conversation_id":@"fixture_peer", @"text":@"offline synthetic text"}];
            return result;
        };
        NSDictionary *original = command(first);
        native.beforeCommit = ^{ observed = second; };
        assert(![gate submit:original scope:first quote:NO] && native.submissions == 0);
        native.beforeCommit = nil;
        observed = first;
        native.duringCommit = ^{ observed = second; };
        assert([[gate submit:original scope:first quote:NO][@"receipt"] isEqual:NSNull.null] && native.submissions == 1);
        native.duringCommit = nil;
        // A new login cannot submit an old task or recover its receipt.
        assert(![gate submit:original scope:first quote:NO]);
        assert(![gate receipt:original scope:second conversations:[NSSet setWithObject:@"fixture_peer"]]);
        NSDictionary *fresh = command(second);
        assert([[gate submit:fresh scope:second quote:NO][@"receipt"] isEqual:NSNull.null]);
        assert(native.submissions == 2);
        observed = nil;
        assert(![gate submit:fresh scope:second quote:NO]);
        observed = second;
        assert([[gate submit:fresh scope:second quote:NO][@"receipt"] isEqual:NSNull.null] && native.submissions == 2);

        NSMutableDictionary *invalid = [command(second) mutableCopy];
        for (id bad in @[@"", @" \n", [NSString stringWithFormat:@"a%Cb", (unichar)0],
                         [@"x" stringByPaddingToLength:16001 withString:@"x" startingAtIndex:0], @42]) {
            invalid[@"text"] = bad;
            assert(![gate submit:invalid scope:second quote:NO]);
        }
        // The SQLite ledger grows beyond the old 4096-entry in-memory limit
        // without evicting uncertain tasks into a possible resend.
        for (NSUInteger i = 1; i < 4096; ++i) @autoreleasepool {
            assert([[gate submit:command(second) scope:second quote:NO][@"receipt"] isEqual:NSNull.null]);
        }
        NSUInteger calls = native.submissions;
        assert(calls == 4097 && [[gate submit:command(second) scope:second quote:NO][@"receipt"] isEqual:NSNull.null]);
        calls++;
        assert([[gate submit:fresh scope:second quote:NO][@"receipt"] isEqual:NSNull.null]);
        assert(native.submissions == calls);
        assert(![gate receipt:fresh scope:second conversations:[NSSet setWithObject:@"another_chat"]] && native.lookups == 0);
        puts("{\"login_changed_before_commit_rejected\":true,\"login_changed_during_commit_unknown\":true,"
             "\"unknown_login_keeps_dedup_history\":true,\"invalid_text_rejected\":true,"
             "\"ledger_keeps_unknown_tasks_past_4096\":true,\"denied_receipt_does_not_read_native\":true,"
             "\"official_wechat_accessed\":false}");
    }
}
