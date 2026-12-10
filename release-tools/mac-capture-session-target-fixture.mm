// Owned target for dynamic loading and IPC. No official WeChat is opened.
#import "../weal/native/macos/capture/bootstrap.h"
#include <array>
#include <cassert>
#include <cstring>
#include <ctime>
#include <dlfcn.h>
#include <fcntl.h>
#include <libproc.h>
#include <sys/socket.h>
#include <sys/un.h>
#include <unistd.h>

extern "C" void fixtureNetworkConstructor(void *, int);
extern "C" unsigned fixtureForwardedCount(void);

static void output(NSDictionary *value) {
    NSData *bytes = [NSJSONSerialization dataWithJSONObject:value options:0 error:nullptr];
    fwrite(bytes.bytes, 1, bytes.length, stdout); puts(""); fflush(stdout);
}
static void inlineString(std::array<uint8_t, 0x278> &value, size_t offset, const char *text) {
    size_t size = std::strlen(text); assert(size <= 22);
    std::memcpy(value.data() + offset, text, size); value[offset + 23] = static_cast<uint8_t>(size);
}
static void deliver(char operation) {
    std::array<uint8_t, 0x278> message = {};
    uint64_t table = 0x100000000ULL + 0x9799028, id = operation == 'G' ? UINT64_MAX : UINT64_MAX - 1;
    uint32_t type = 1, now = static_cast<uint32_t>(time(nullptr));
    std::memcpy(message.data(), &table, 8); std::memcpy(message.data() + 0xc, &type, 4);
    std::memcpy(message.data() + 0xf8, &id, 8); std::memcpy(message.data() + 0x114, &now, 4);
    inlineString(message, 0x18, operation == 'G' ? "fixture@chatroom" : operation == 'F' ? "not_selected" : "fixture_peer");
    inlineString(message, 0x30, "fixture_self");
    inlineString(message, 0x130, operation == 'G' ? "member:\nhello" : "hello");
    fixtureNetworkConstructor(message.data(), 1);
    assert(message[0x130] == 0);
}

// Owned test backend. This records commands instead of invoking any WeChat
// function. Native IDs below are explicitly synthetic, never device evidence.
@interface FixtureSender : NSObject <WEALCaptureNativeSender>
@property(nonatomic) NSMutableArray *commands;
@property(nonatomic) NSMutableDictionary *receipts;
@property(nonatomic) BOOL acknowledge;
@property(nonatomic) NSUInteger lookups;
@end
@implementation FixtureSender
- (instancetype)init {
    if ((self = [super init])) { _commands = [NSMutableArray new]; _receipts = [NSMutableDictionary new]; }
    return self;
}
- (NSDictionary *)capabilities { return @{@"text":@YES, @"quote":@YES}; }
- (NSDictionary *)submit:(NSDictionary *)command {
    assert(NSThread.isMainThread);
    [_commands addObject:command];
    NSString *native = [NSString stringWithFormat:@"%lu", 1000UL + _commands.count];
    if ([command[@"text"] isEqual:@"conflicting-native-id"]) native = @"1001";
    NSDictionary *result = @{@"native_id":native, @"state":@"native_queued"};
    _receipts[command[@"task_id"]] = result;
    if ([command[@"text"] isEqual:@"lose-ack"]) return nil;
    if ([command[@"text"] isEqual:@"native-exception"]) @throw [NSException exceptionWithName:@"fixture" reason:nil userInfo:nil];
    if ([command[@"text"] isEqual:@"native-cpp-exception"]) throw 7;
    return result;
}
- (NSDictionary *)receipt:(NSDictionary *)command {
    assert(NSThread.isMainThread);
    _lookups++;
    NSDictionary *result = _receipts[command[@"task_id"]];
    if (!result || !_acknowledge) return result;
    return @{@"state":@"server_accepted", @"native_id":result[@"native_id"],
             @"server_id":[NSString stringWithFormat:@"%llu", (unsigned long long)[result[@"native_id"] longLongValue] + 10000]};
}
@end

int main(int argc, char **argv) {
    @autoreleasepool {
        assert(argc == 2);
        NSDictionary *env = NSProcessInfo.processInfo.environment;
        int connection = socket(AF_UNIX, SOCK_STREAM, 0);
        sockaddr_un address = {}; address.sun_family = AF_UNIX;
        const char *path = [env[@"WEAL_SESSION_FIXTURE_SOCKET"] fileSystemRepresentation];
        assert(path && std::strlen(path) < sizeof(address.sun_path));
        std::strcpy(address.sun_path, path);
        assert(connect(connection, reinterpret_cast<sockaddr *>(&address), sizeof(address)) == 0);
        pid_t companion = 0; socklen_t size = sizeof(companion);
        assert(getsockopt(connection, SOL_LOCAL, LOCAL_PEERPID, &companion, &size) == 0);
        struct proc_bsdinfo info = {};
        assert(proc_pidinfo(getpid(), PROC_PIDTBSDINFO, 0, &info, sizeof(info)) == sizeof(info));
        NSDictionary *instance = @{@"pid":@(getpid()), @"started_us":@(info.pbi_start_tvsec * 1000000ULL + info.pbi_start_tvusec)};
        __block NSString *login = @"00000000-0000-4000-8000-000000000001";
        __block BOOL known = YES;
        WEALCaptureLoginSnapshot snapshot = ^NSDictionary * {
            return known ? @{@"self_id":@"fixture_self", @"login_session_id":login, @"desktop_instance":instance} : nil;
        };
        void *library = dlopen(argv[1], RTLD_NOW | RTLD_LOCAL);
        if (!library) { fprintf(stderr, "%s\n", dlerror()); return 2; }
        using Begin = decltype(&WEALCaptureBegin);
        auto begin = reinterpret_cast<Begin>(dlsym(library, "WEALCaptureBegin")); assert(begin);
        using BeginSending = decltype(&WEALCaptureBeginWithSender);
        auto beginSending = reinterpret_cast<BeginSending>(dlsym(library, "WEALCaptureBeginWithSender")); assert(beginSending);
        FixtureSender *sender = [env[@"WEAL_SESSION_FIXTURE_MODE"] isEqual:@"sending"] ? [FixtureSender new] : nil;
        weal::CallsiteResult result;
        NSString *key = env[@"WEAL_SESSION_FIXTURE_KEY"];
        if ([env[@"WEAL_SESSION_FIXTURE_MODE"] isEqual:@"bad-key"]) key = [@"0" stringByPaddingToLength:64 withString:@"0" startingAtIndex:0];
        WEALCaptureSession *session = beginSending(connection, companion, key, snapshot, sender, true, &result);
        assert(session && result == weal::CallsiteResult::installed);
        assert(!begin(connection, companion, key, snapshot, false, &result) && result == weal::CallsiteResult::occupied);
        // Simulate a loader releasing its handle: forwarding code must stay resident.
        assert(dlclose(library) == 0);
        output(@{@"state":@"loaded", @"scope":snapshot(), @"dlopen_in_owned_process":@YES});
        int flags = fcntl(STDIN_FILENO, F_GETFL); assert(flags >= 0);
        assert(fcntl(STDIN_FILENO, F_SETFL, flags | O_NONBLOCK) == 0);
        BOOL running = YES;
        while (running) {
            CFRunLoopRunInMode(kCFRunLoopDefaultMode, 0.01, true);
            char operation = 0;
            if (read(STDIN_FILENO, &operation, 1) != 1) continue;
            if (operation == 'P' || operation == 'G' || operation == 'F') deliver(operation);
            else if (operation == 'S') login = @"00000000-0000-4000-8000-000000000002";
            else if (operation == 'N') known = NO;
            else if (operation == 'R') known = YES;
            else if (operation == 'E') { NSDictionary *old = snapshot(); known = NO; [session loginEndedForScope:old]; }
            else if (operation == 'C') {
                [session close]; close(connection);
                connection = socket(AF_UNIX, SOCK_STREAM, 0); assert(connection >= 0);
                assert(connect(connection, reinterpret_cast<sockaddr *>(&address), sizeof(address)) == 0);
                session = beginSending(connection, companion, env[@"WEAL_SESSION_FIXTURE_NEXT_KEY"], snapshot, sender, false, &result);
                assert(session && result == weal::CallsiteResult::installed);
            }
            else if (operation == 'Q') { [session close]; running = NO; }
            else if (operation == 'A') sender.acknowledge = YES;
            else if (operation == 'D') { /* Return the owned backend's recorded destinations. */ }
            else continue;
            output(@{@"operation":[NSString stringWithFormat:@"%c", operation], @"original_calls":@(fixtureForwardedCount()),
                     @"native_submissions":sender.commands ?: @[], @"receipt_lookups":@(sender.lookups)});
        }
        close(connection);
    }
}
