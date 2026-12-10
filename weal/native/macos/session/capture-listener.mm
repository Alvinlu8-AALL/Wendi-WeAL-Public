#import "capture-listener.h"
#import "peer-identity.h"
#include <Security/Security.h>
#include <cerrno>
#include <cmath>
#include <cstdlib>
#include <cstring>
#include <fcntl.h>
#include <poll.h>
#include <sys/socket.h>
#include <sys/stat.h>
#include <sys/un.h>
#include <unistd.h>
#include <os/log.h>

NSErrorDomain const WEALCaptureListenerErrorDomain = @"org.wendi.public.weal.capture-listener";
NSString *const WEALCaptureListenerErrorStageKey = @"stage";

static void listenerFailure(const char *stage, int error, NSError **result) {
    static os_log_t log = os_log_create("org.wendi.public.weal.native", "startup");
    os_log_with_type(log, OS_LOG_TYPE_DEFAULT, "listener-failed stage=%{public}s errno=%d", stage, error);
    if (result) *result = [NSError errorWithDomain:WEALCaptureListenerErrorDomain code:error
        userInfo:@{WEALCaptureListenerErrorStageKey:@(stage)}];
}

@implementation WEALCaptureListener {
    int _listener;
    WEALDesktopTarget *_target;
    NSDictionary *_invitation;
    NSString *_directory, *_socketPath;
    BOOL _consumed;
}
- (instancetype)initWithTarget:(WEALDesktopTarget *)target directory:(NSURL *)directory {
    return [self initWithTarget:target directory:directory error:nullptr];
}
- (instancetype)initWithTarget:(WEALDesktopTarget *)target directory:(NSURL *)directory error:(NSError **)error {
    if (error) *error = nil;
    if (!(self = [super init])) return nil;
    _listener = -1;
    if (!NSThread.isMainThread || ![target isCurrent] || !directory.isFileURL) {
        listenerFailure("target", 0, error); return nil;
    }
    NSDictionary *companion = wealOwnCompanionIdentity();
    if (!companion) { listenerFailure("companion", 0, error); return nil; }
    NSURL *base = directory.URLByResolvingSymlinksInPath.URLByStandardizingPath;
    NSString *pattern = [[base.path stringByAppendingPathComponent:@".weal-XXXXXX"] copy];
    NSData *encoded = [pattern dataUsingEncoding:NSUTF8StringEncoding allowLossyConversion:NO];
    if (!encoded.length || encoded.length + sizeof("/bridge.sock") >= sizeof(sockaddr_un{}.sun_path)) {
        listenerFailure("path-length", ENAMETOOLONG, error); return nil;
    }
    char storage[sizeof(sockaddr_un{}.sun_path)] = {};
    std::memcpy(storage, encoded.bytes, encoded.length);
    if (!mkdtemp(storage)) { listenerFailure("directory", errno, error); return nil; }
    _directory = [[NSFileManager defaultManager] stringWithFileSystemRepresentation:storage length:std::strlen(storage)];
    _socketPath = [_directory stringByAppendingPathComponent:@"bridge.sock"];
    unsigned char random[32];
    if (SecRandomCopyBytes(kSecRandomDefault, sizeof(random), random) != errSecSuccess) {
        listenerFailure("random", 0, error); return nil;
    }
    NSMutableString *key = [NSMutableString stringWithCapacity:64];
    for (unsigned char byte : random) [key appendFormat:@"%02x", byte];
    _listener = socket(AF_UNIX, SOCK_STREAM, 0);
    if (_listener < 0) { listenerFailure("socket", errno, error); return nil; }
    if (fcntl(_listener, F_SETFD, FD_CLOEXEC) || fcntl(_listener, F_SETFL, O_NONBLOCK)) {
        listenerFailure("flags", errno, error); return nil;
    }
    sockaddr_un address = {};
    address.sun_family = AF_UNIX;
    const char *path = _socketPath.fileSystemRepresentation;
    if (!path || std::strlen(path) >= sizeof(address.sun_path)) {
        listenerFailure("socket-path-length", ENAMETOOLONG, error); return nil;
    }
    std::strcpy(address.sun_path, path);
    address.sun_len = sizeof(address);
    if (bind(_listener, reinterpret_cast<sockaddr *>(&address), sizeof(address))) {
        listenerFailure("bind", errno, error); return nil;
    }
    if (chmod(address.sun_path, 0600) || listen(_listener, 4)) {
        listenerFailure("listen", errno, error); return nil;
    }
    _target = target;
    _invitation = @{@"version":@1, @"socket_path":_socketPath, @"bootstrap_key":[key copy],
                    @"companion":companion, @"target_instance":target.instance};
    if (!wealCaptureInvitationValid(_invitation)) { listenerFailure("invitation", 0, error); return nil; }
    return self;
}
- (void)dealloc { [self close]; }
- (NSDictionary *)invitation { @synchronized (self) { return _invitation; } }
- (void)close {
    @synchronized (self) {
        _consumed = YES; _invitation = nil;
        if (_listener >= 0) { ::close(_listener); _listener = -1; }
        if (_socketPath) { unlink(_socketPath.fileSystemRepresentation); _socketPath = nil; }
        // Never recursively delete anything; only the private empty directory.
        if (_directory) { rmdir(_directory.fileSystemRepresentation); _directory = nil; }
    }
}
- (id<WEALPersonalSource>)acceptSourceForConversations:(NSArray<NSString *> *)chats timeout:(NSTimeInterval)timeout {
    if (!NSThread.isMainThread || !std::isfinite(timeout) || timeout <= 0 || timeout > 10) return nil;
    @synchronized (self) {
        if (_consumed || _listener < 0 || ![_target isCurrent]) { [self close]; return nil; }
        _consumed = YES;
        NSString *key = _invitation[@"bootstrap_key"];
        NSTimeInterval deadline = NSProcessInfo.processInfo.systemUptime + timeout;
        int connected = -1;
        for (unsigned attempts = 0; attempts < 32;) {
            NSTimeInterval left = deadline - NSProcessInfo.processInfo.systemUptime;
            if (left <= 0 || ![_target isCurrent]) break;
            pollfd pending = {_listener, POLLIN, 0};
            int ready = poll(&pending, 1, static_cast<int>(left * 1000) + 1);
            if (ready < 0 && errno == EINTR) continue;
            if (ready <= 0 || !(pending.revents & POLLIN)) break;
            int fd = accept(_listener, nullptr, nullptr);
            if (fd < 0 && (errno == EINTR || errno == EAGAIN || errno == EWOULDBLOCK)) continue;
            if (fd < 0) break;
            attempts++;
            pid_t peer = 0; socklen_t size = sizeof(peer);
            uid_t user; gid_t group;
            if (fcntl(fd, F_SETFD, FD_CLOEXEC) == 0 &&
                getsockopt(fd, SOL_LOCAL, LOCAL_PEERPID, &peer, &size) == 0 && size == sizeof(peer) &&
                peer == _target.pid && getpeereid(fd, &user, &group) == 0 && user == geteuid() && [_target isCurrent]) {
                connected = fd; break;
            }
            ::close(fd);
        }
        [self close];
        if (connected < 0) return nil;
        id<WEALPersonalSource> source = WEALOpenCapturedPersonalSource(connected, _target, key, chats);
        ::close(connected);
        if (![_target isCurrent]) { [source close]; return nil; }
        return source;
    }
}
@end
