// A named Unix socket in an owned temporary directory, both ends in this test.
// No vendor application, prepared client, account files or loader in this test.
#import "../weal/native/macos/session/captured-source.h"
#include <arpa/inet.h>
#include <atomic>
#include <cerrno>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <sys/socket.h>
#include <sys/stat.h>
#include <sys/un.h>
#include <thread>
#include <unistd.h>

namespace {
std::atomic<unsigned> checks{0};
std::atomic<bool> lateWriteAccepted{false};
NSString *const token = @"00000000-0000-4000-8000-000000000011";
NSString *const nextPage = @"00000000-0000-4000-8000-000000000012";
NSString *const login = @"00000000-0000-4000-8000-000000000013";
NSString *key;

void expect(bool condition, const char *label) {
    ++checks;
    if (!condition) { std::fprintf(stderr, "%s\n", label); std::abort(); }
}

class OwnedSocketEndpoints {
public:
    int source = -1, capture = -1;
    OwnedSocketEndpoints(const OwnedSocketEndpoints &) = delete;
    OwnedSocketEndpoints &operator=(const OwnedSocketEndpoints &) = delete;
    OwnedSocketEndpoints() {
        char directory[] = "/tmp/weal-owned-directory-XXXXXX";
        expect(mkdtemp(directory), "create owned local test directory");
        sockaddr_un address{};
        address.sun_family = AF_UNIX;
        auto length = std::snprintf(address.sun_path, sizeof(address.sun_path), "%s/peer", directory);
        expect(length > 0 && static_cast<size_t>(length) < sizeof(address.sun_path), "owned path fits");
        int listener = socket(AF_UNIX, SOCK_STREAM, 0);
        expect(listener >= 0 && bind(listener, reinterpret_cast<sockaddr *>(&address), sizeof(address)) == 0 &&
            chmod(address.sun_path, 0600) == 0 && listen(listener, 1) == 0, "owned listener is ready");
        source = socket(AF_UNIX, SOCK_STREAM, 0);
        expect(source >= 0 && connect(source, reinterpret_cast<sockaddr *>(&address), sizeof(address)) == 0,
            "connect only the owned endpoints");
        capture = accept(listener, nullptr, nullptr);
        ::close(listener);
        unlink(address.sun_path);
        rmdir(directory);
        int enabled = 1;
        timeval timeout{4,0};
        expect(capture >= 0 && setsockopt(capture, SOL_SOCKET, SO_NOSIGPIPE, &enabled, sizeof(enabled)) == 0 &&
            setsockopt(capture, SOL_SOCKET, SO_RCVTIMEO, &timeout, sizeof(timeout)) == 0,
            "owned stub has a bounded read and can observe closed-peer writes");
    }
    void releaseSource() { if (source >= 0) { ::close(source); source = -1; } }
    ~OwnedSocketEndpoints() { releaseSource(); if (capture >= 0) ::close(capture); }
};

bool transfer(int fd, void *buffer, size_t size, bool writing) {
    auto *data = static_cast<uint8_t *>(buffer);
    while (size) {
        ssize_t count = writing ? send(fd, data, size, 0) : recv(fd, data, size, 0);
        if (count < 0 && errno == EINTR) continue;
        if (count <= 0) return false;
        data += count;
        size -= static_cast<size_t>(count);
    }
    return true;
}

NSDictionary *request(int ownedPeer, NSString *op, NSDictionary *args) {
    uint32_t raw = 0;
    expect(transfer(ownedPeer, &raw, sizeof(raw), false), "owned peer receives a frame length");
    uint32_t size = ntohl(raw);
    expect(size && size <= 4096, "owned request length is bounded");
    NSMutableData *bytes = [NSMutableData dataWithLength:size];
    expect(transfer(ownedPeer, bytes.mutableBytes, size, false), "owned peer receives one complete request frame");
    NSDictionary *packet = [NSJSONSerialization JSONObjectWithData:bytes options:0 error:nullptr];
    expect([packet[@"op"] isEqual:op] && [packet[@"args"] isEqual:args] && packet[@"id"] != nil,
        "request has the expected command, exact parameters and an ID");
    return packet;
}

bool reply(int ownedPeer, NSDictionary *req, NSDictionary *value) {
    NSData *bytes = [NSJSONSerialization dataWithJSONObject:@{@"id":req[@"id"],@"data":value} options:0 error:nullptr];
    uint32_t length = htonl(static_cast<uint32_t>(bytes.length));
    return transfer(ownedPeer, &length, sizeof(length), true) &&
        transfer(ownedPeer, const_cast<void *>(bytes.bytes), bytes.length, true);
}

NSDictionary *page(NSDictionary *scope, NSString *name, NSString *next) {
    NSMutableDictionary *value = [@{@"scope":scope,@"source":@"native_local_database",@"complete":@YES,
        @"entries":@[@{@"id":name,@"kind":@"private",@"nickname":@"Owned contact"}]} mutableCopy];
    if (next) value[@"next"] = next;
    return value;
}

void runMainUntil(BOOL (^ready)(void)) {
    NSTimeInterval deadline = NSProcessInfo.processInfo.systemUptime + 4;
    while (!ready() && NSProcessInfo.processInfo.systemUptime < deadline)
        CFRunLoopRunInMode(kCFRunLoopDefaultMode, 0.03, true);
    expect(ready(), "owned completion or cancellation arrived before its deadline");
}
}

@implementation WEALDesktopTarget
+ (instancetype)runningTargetWithError:(NSString **)reason { (void)reason; return [self new]; }
- (pid_t)pid { return getpid(); }
- (NSDictionary *)instance { return @{@"pid":@(self.pid), @"started_us":@1000}; }
- (BOOL)isSameProcess { return YES; }
- (BOOL)isCurrent { return YES; }
- (BOOL)matchesApplication:(NSRunningApplication *)app { (void)app; return NO; }
@end

namespace {
NSDictionary *ownedScope(WEALDesktopTarget *target) {
    return @{@"self_id":@"fixture_self",@"desktop_instance":target.instance,@"login_session_id":login};
}

void beginPeer(int fd, NSDictionary *scope) {
    NSDictionary *hello = request(fd, @"hello", @{@"protocol":@1, @"bootstrap_key":key});
    expect(reply(fd, hello, @{@"protocol":@1, @"desktop_instance":scope[@"desktop_instance"]}), "owned peer welcomes its fixture source");
}

void fetchBothPages() {
    OwnedSocketEndpoints endpoints;
    WEALDesktopTarget *target = [WEALDesktopTarget new];
    NSDictionary *scope = ownedScope(target);
    int peer = endpoints.capture;
    std::thread capture([peer,scope] { @autoreleasepool {
        beginPeer(peer, scope);
        NSDictionary *pending = @{@"scope":scope, @"pending":token};
        NSDictionary *initial = request(peer, @"get_contacts", @{@"scope":scope});
        expect(reply(peer, initial, pending), "first directory request returns a pending token");
        NSDictionary *poll = request(peer, @"get_contacts", @{@"scope":scope,@"cursor":token});
        expect(reply(peer, poll, pending), "first poll is still pending under the same token");
        poll = request(peer, @"get_contacts", @{@"scope":scope,@"cursor":token});
        expect(reply(peer, poll, page(scope, @"fixture_first", nextPage)), "second poll completes the first page");
        NSDictionary *next = request(peer, @"get_contacts", @{@"scope":scope,@"cursor":nextPage});
        expect(reply(peer, next, page(scope, @"fixture_second", nil)), "next page uses the actual directory cursor");
    } });
    id<WEALPersonalSource> source = WEALOpenCapturedPersonalSource(endpoints.source, target, key, @[]);
    expect(source != nil, "the real source is authenticated against the owned peer");
    endpoints.releaseSource();
    __block NSDictionary *received = nil;
    __block NSUInteger completed = 0;
    [source readContactPage:@{@"scope":scope} completion:^(NSDictionary *value) { received = value; ++completed; }];
    expect(completed == 0, "pending is not exposed as a completed page");
    runMainUntil(^BOOL { return completed != 0; });
    expect(completed == 1 && [received isEqual:page(scope, @"fixture_first", nextPage)], "only the scoped ready first page is returned");
    [source readContactPage:@{@"scope":scope,@"cursor":received[@"next"]} completion:^(NSDictionary *value) {
        received = value; ++completed;
    }];
    runMainUntil(^BOOL { return completed == 2; });
    expect([received isEqual:page(scope, @"fixture_second", nil)], "second page completes in the same scope without another cursor");
    [source close];
    capture.join();
}

void cancelPendingPage() {
    OwnedSocketEndpoints endpoints;
    WEALDesktopTarget *target = [WEALDesktopTarget new];
    NSDictionary *scope = ownedScope(target);
    int peer = endpoints.capture;
    std::atomic<bool> pendingPoll{false};
    dispatch_semaphore_t closed = dispatch_semaphore_create(0);
    std::thread capture([peer,scope,&pendingPoll,closed] { @autoreleasepool {
        beginPeer(peer, scope);
        NSDictionary *pending = @{@"scope":scope, @"pending":token};
        NSDictionary *initial = request(peer, @"get_contacts", @{@"scope":scope});
        expect(reply(peer, initial, pending), "cancellable request first returns pending");
        NSDictionary *poll = request(peer, @"get_contacts", @{@"scope":scope,@"cursor":token});
        expect(reply(peer, poll, pending), "cancellable request has an active poll");
        pendingPoll.store(true);
        expect(dispatch_semaphore_wait(closed, dispatch_time(DISPATCH_TIME_NOW, 4 * NSEC_PER_SEC)) == 0,
            "owned client closed while pagination was pending");
        // A successful send only means the kernel queued the synthetic bytes.
        // Verify actual suppression at the product callback below.
        lateWriteAccepted.store(reply(peer, poll, page(scope, @"late_fixture", nil)));
    } });
    id<WEALPersonalSource> source = WEALOpenCapturedPersonalSource(endpoints.source, target, key, @[]);
    expect(source != nil, "cancel case uses the real captured source");
    endpoints.releaseSource();
    __block NSDictionary *received = nil;
    __block NSUInteger completed = 0;
    [source readContactPage:@{@"scope":scope} completion:^(NSDictionary *value) { received = value; ++completed; }];
    auto *pollObserved = &pendingPoll;
    runMainUntil(^BOOL { return pollObserved->load(); });
    expect(completed == 0, "source still waits after the first poll");
    [source close];
    dispatch_semaphore_signal(closed);
    runMainUntil(^BOOL { return completed != 0; });
    capture.join();
    __block BOOL settled = NO;
    [NSTimer scheduledTimerWithTimeInterval:0.2 repeats:NO block:^(NSTimer *) { settled = YES; }];
    runMainUntil(^BOOL { return settled; });
    expect(completed == 1 && !received, "cancellation calls completion once with no rows");
}

void readAndCancelInterval() {
    OwnedSocketEndpoints endpoints;
    WEALDesktopTarget *target = [WEALDesktopTarget new];
    NSDictionary *scope = ownedScope(target);
    NSArray *chats = @[@"fixture_peer"];
    NSDictionary *permissions = @{@"text":@NO, @"quote":@NO, @"recover_messages":@YES};
    NSDictionary *cursor = @{@"created_at":@1700000007, @"sort_id":@"18446744073709551615", @"local_id":@72};
    NSMutableDictionary *initial = [scope mutableCopy];
    [initial addEntriesFromDictionary:@{@"conversation_id":chats[0], @"from_s":@1700000000, @"to_s":@1700000009, @"limit":@8}];
    NSMutableDictionary *subsequent = [initial mutableCopy]; subsequent[@"cursor"] = cursor;
    NSMutableDictionary *page = [initial mutableCopy];
    [page addEntriesFromDictionary:@{@"complete":@NO, @"next":cursor, @"native_count":@1,
        @"items":@[@{@"conversation":chats[0], @"native_type":@43, @"direction":@"outgoing", @"content_omitted":@YES}]}];
    int peer = endpoints.capture;
    std::thread capture([peer,scope,chats,permissions,initial,subsequent,page] { @autoreleasepool {
        beginPeer(peer, scope);
        NSDictionary *identity = request(peer, @"get_login_info", @{});
        expect(reply(peer, identity, @{@"user_id":scope[@"self_id"], @"weal":@{@"version":@1,
            @"desktop_instance":scope[@"desktop_instance"], @"login_session_id":scope[@"login_session_id"],
            @"scoped_text":@NO, @"native_quote":@NO, @"send_receipts":@NO,
            @"history_interval_v1":@YES}}), "fixture offers its scoped interval capability");
        NSDictionary *subscribe = request(peer, @"subscribe", @{@"scope":scope, @"conversations":chats, @"permissions":permissions});
        expect(reply(peer, subscribe, @{@"scope":scope, @"subscription_id":nextPage}), "owned subscription acknowledged");
        NSDictionary *begin = request(peer, @"interval_begin", @{@"scope":scope, @"subscription_id":nextPage, @"command":initial});
        expect(reply(peer, begin, @{@"interval_id":token}), "interval begins across actual owned transport");
        NSDictionary *envelope = @{@"scope":scope, @"subscription_id":nextPage, @"command":@{@"interval_id":token}};
        NSDictionary *poll = request(peer, @"interval_poll", envelope);
        expect(reply(peer, poll, @{@"interval_id":token, @"state":@"pending"}), "interval stays pending once");
        poll = request(peer, @"interval_poll", envelope);
        expect(reply(peer, poll, @{@"interval_id":token, @"state":@"ready", @"data":page}), "interval's ready reply retains exact cursor");
        begin = request(peer, @"interval_begin", @{@"scope":scope, @"subscription_id":nextPage, @"command":subsequent});
        expect(reply(peer, begin, @{@"interval_id":token}), "next request includes actual preceding cursor");
        poll = request(peer, @"interval_poll", envelope);
        expect(reply(peer, poll, @{@"interval_id":token, @"state":@"pending"}), "next interval stays pending before cancellation");
        NSDictionary *cancel = request(peer, @"interval_cancel", envelope);
        expect(reply(peer, cancel, @{@"cancelled":@YES}), "same-scope cancellation reaches capture endpoint");
    } });
    id<WEALPersonalSource> source = WEALOpenCapturedPersonalSource(endpoints.source, target, key, chats);
    expect(source != nil, "interval uses actual CapturedSource");
    endpoints.releaseSource();
    expect([source subscribe:scope permissions:permissions events:(id<WEALPersonalEvents>)[NSObject new]], "fixture subscribed with no live events");
    NSMutableDictionary *foreign = [initial mutableCopy]; foreign[@"conversation_id"] = @"fixture_other";
    __block unsigned calls = 0;
    [source historyIntervalPage:foreign completion:^(NSDictionary *value) { expect(!value, "unselected chat rejected before the wire"); ++calls; }];
    expect(calls == 1, "unselected request rejects immediately");
    [source historyIntervalPage:initial completion:^(NSDictionary *value) { expect([value isEqual:page], "actual CapturedSource returns full ready page"); ++calls; }];
    expect(calls == 1, "pending interval sends no early result");
    runMainUntil(^BOOL { return calls == 2; });
    [source historyIntervalPage:subsequent completion:^(NSDictionary *value) { expect(!value, "cancelled interval delivers no rows"); ++calls; }];
    [source cancelHistoryInterval];
    runMainUntil(^BOOL { return calls == 3; });
    [source close];
    capture.join();
}
}

int main() { @autoreleasepool {
    key = [@"" stringByPaddingToLength:64 withString:@"a" startingAtIndex:0];
    fetchBothPages();
    cancelPendingPage();
    readAndCancelInterval();
    std::printf("{\"checks\":%u,\"real_captured_source\":true,\"owned_socket_only\":true,\"wechat_loaded\":false,"
        "\"late_write_attempted\":true,\"kernel_accepted_late_write\":%s}\n", checks.load(), lateWriteAccepted ? "true" : "false");
    return 0;
} }
