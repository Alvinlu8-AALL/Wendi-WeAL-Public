// Replaces ONLY official desktop selection and the source factory in the test.
// The protocol adapter, driver host, decoder, framing and capture are products.
#import "../weal/native/macos/session/captured-source.h"
#include <cassert>
#include <cstdlib>
#include <cstring>
#include <libproc.h>
#include <poll.h>
#include <sys/socket.h>
#include <sys/stat.h>
#include <sys/un.h>
#include <unistd.h>

static int connected = -1;
static pid_t peer = 0;
static NSDictionary *instance;
static BOOL matchesFixture(pid_t pid) {
    char path[PROC_PIDPATHINFO_MAXSIZE];
    return proc_pidpath(pid, path, sizeof(path)) > 0 &&
        [@(path) isEqual:NSProcessInfo.processInfo.environment[@"WEAL_SESSION_FIXTURE_EXECUTABLE"]];
}
@implementation WEALDesktopTarget
+ (instancetype)runningTargetWithError:(NSString **)reason {
    (void)reason;
    NSDictionary *env = NSProcessInfo.processInfo.environment;
    const char *path = [env[@"WEAL_SESSION_FIXTURE_SOCKET"] fileSystemRepresentation];
    sockaddr_un address = {}; address.sun_family = AF_UNIX;
    assert(path && std::strlen(path) < sizeof(address.sun_path)); std::strcpy(address.sun_path, path);
    int listener = socket(AF_UNIX, SOCK_STREAM, 0); assert(listener >= 0);
    assert(bind(listener, reinterpret_cast<sockaddr *>(&address), sizeof(address)) == 0);
    assert(chmod(path, 0600) == 0 && listen(listener, 1) == 0);
    pollfd ready = {listener, POLLIN, 0}; assert(poll(&ready, 1, 10000) == 1);
    connected = accept(listener, nullptr, nullptr); close(listener); assert(connected >= 0);
    socklen_t size = sizeof(peer); uid_t user; gid_t group;
    assert(getsockopt(connected, SOL_LOCAL, LOCAL_PEERPID, &peer, &size) == 0 && matchesFixture(peer));
    assert(getpeereid(connected, &user, &group) == 0 && user == geteuid());
    struct proc_bsdinfo info = {};
    assert(proc_pidinfo(peer, PROC_PIDTBSDINFO, 0, &info, sizeof(info)) == sizeof(info));
    instance = @{@"pid":@(peer), @"started_us":@(info.pbi_start_tvsec * 1000000ULL + info.pbi_start_tvusec)};
    return [self new];
}
- (pid_t)pid { return peer; }
- (NSDictionary *)instance { return instance; }
- (BOOL)isSameProcess {
    struct proc_bsdinfo info = {};
    return matchesFixture(peer) && proc_pidinfo(peer, PROC_PIDTBSDINFO, 0, &info, sizeof(info)) == sizeof(info) &&
        [instance[@"started_us"] unsignedLongLongValue] == info.pbi_start_tvsec * 1000000ULL + info.pbi_start_tvusec;
}
- (BOOL)isCurrent { return [self isSameProcess]; }
- (BOOL)matchesApplication:(NSRunningApplication *)application { (void)application; return NO; }
@end

id<WEALPersonalSource> WEALOpenPersonalSource(WEALDesktopTarget *target) {
    auto source = WEALOpenCapturedPersonalSource(connected, target,
        NSProcessInfo.processInfo.environment[@"WEAL_SESSION_FIXTURE_KEY"], @[@"fixture_peer", @"fixture@chatroom"]);
    close(connected); connected = -1;
    return source;
}
id<WEALPersonalSource> WEALOpenApprovedPersonalSource(NSDictionary *, WEALDesktopTarget **, NSString **) {
    std::abort(); // This owned target fixture must never launch or attach a real client.
}
