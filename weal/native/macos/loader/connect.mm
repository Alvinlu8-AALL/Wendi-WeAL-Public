#import "connect.h"
#import "../session/peer-identity.h"
#import "weal-desktop-instance.h"
#include <cerrno>
#include <cstring>
#include <fcntl.h>
#include <os/log.h>
#include <poll.h>
#include <sys/socket.h>
#include <sys/un.h>
#include <unistd.h>

namespace {
int failedSocket(int fd, int error, const char *stage) {
    static os_log_t log = os_log_create("org.wendi.public.weal.native", "startup");
    // Fixed stage labels only; never log the private invitation or socket path.
    os_log_with_type(log, OS_LOG_TYPE_DEFAULT, "socket-connect-failed stage=%{public}s errno=%d", stage, error);
    if (fd >= 0) close(fd);
    return -1;
}

bool ownTarget(NSDictionary *invitation) {
    NSDictionary *target = invitation[@"target_instance"];
    return [target[@"pid"] intValue] == getpid() &&
        wealProcessStartMicros(getpid()) == [target[@"started_us"] unsignedLongLongValue];
}

int connectSocket(NSString *path) {
    int fd = socket(AF_UNIX, SOCK_STREAM, 0), one = 1;
    if (fd < 0) return failedSocket(fd, errno, "socket");
    if (fcntl(fd, F_SETFD, FD_CLOEXEC)) return failedSocket(fd, errno, "close-on-exec");
    if (fcntl(fd, F_SETFL, O_NONBLOCK)) return failedSocket(fd, errno, "nonblocking");
    if (setsockopt(fd, SOL_SOCKET, SO_NOSIGPIPE, &one, sizeof(one)))
        return failedSocket(fd, errno, "no-sigpipe");
    sockaddr_un address = {}; address.sun_family = AF_UNIX; address.sun_len = sizeof(address);
    const char *name = path.fileSystemRepresentation;
    if (!name || std::strlen(name) >= sizeof(address.sun_path)) return failedSocket(fd, ENAMETOOLONG, "path-length");
    std::strcpy(address.sun_path, name);
    int result = connect(fd, reinterpret_cast<sockaddr *>(&address), sizeof(address));
    if (result == 0) return fd;
    if (errno != EINPROGRESS && errno != EWOULDBLOCK) return failedSocket(fd, errno, "connect");
    NSTimeInterval deadline = NSProcessInfo.processInfo.systemUptime + 3;
    while (NSProcessInfo.processInfo.systemUptime < deadline) {
        NSTimeInterval left = deadline - NSProcessInfo.processInfo.systemUptime;
        if (left <= 0) break;
        pollfd pending = {fd, POLLOUT, 0};
        int ready = poll(&pending, 1, static_cast<int>(left * 1000) + 1);
        if (ready < 0 && errno == EINTR) continue;
        if (ready < 0) return failedSocket(fd, errno, "poll");
        if (!ready) break;
        int error = 0; socklen_t length = sizeof(error);
        if (getsockopt(fd, SOL_SOCKET, SO_ERROR, &error, &length)) return failedSocket(fd, errno, "socket-error-query");
        if (error) return failedSocket(fd, error, "socket-error");
        if (pending.revents & POLLOUT) return fd;
        return failedSocket(fd, ECONNABORTED, "poll-events");
    }
    return failedSocket(fd, ETIMEDOUT, "timeout");
}
}

extern "C" BOOL WEALLoaderConnectInvitation(NSDictionary *invitation,
    WEALCaptureLoginSnapshot snapshot, id<WEALCaptureNativeSender> sender,
    void (^completion)(WEALCaptureSession *, WEALLoaderConnectResult)) {
    if (!NSThread.isMainThread || !snapshot || !completion) return NO;
    if (WEALLoaderGetState() != WEALLoaderState::armed) {
        completion(nil, WEALLoaderConnectResult::unavailable); return YES;
    }
    NSData *json = nil;
    if ([invitation isKindOfClass:NSDictionary.class] && [NSJSONSerialization isValidJSONObject:invitation])
        json = [NSJSONSerialization dataWithJSONObject:invitation options:0 error:nullptr];
    NSDictionary *ticket = json.length && json.length <= 4096 ?
        [NSJSONSerialization JSONObjectWithData:json options:0 error:nullptr] : nil;
    if (!wealCaptureInvitationValid(ticket) || !ownTarget(ticket)) {
        completion(nil, WEALLoaderConnectResult::invalidInvitation); return YES;
    }
    // Initial code-identity inspection and connection waits are off the UI
    // thread. Neither this block nor the initial hello invokes the login provider.
    dispatch_async(dispatch_get_global_queue(QOS_CLASS_USER_INITIATED, 0), ^{
        @autoreleasepool {
            int fd = connectSocket(ticket[@"socket_path"]);
            WEALLoaderConnectResult result = WEALLoaderConnectResult::connected;
            if (fd < 0) result = WEALLoaderConnectResult::transportFailed;
            else if (!wealConnectedPeerMatchesIdentity(fd, ticket[@"companion"])) {
                close(fd); fd = -1; result = WEALLoaderConnectResult::wrongPeer;
            }
            dispatch_async(dispatch_get_main_queue(), ^{
                WEALCaptureSession *session = nil;
                WEALLoaderConnectResult finalResult = result;
                if (fd >= 0) {
                    // Recheck PID generation/code identity after the queue hop.
                    if (!ownTarget(ticket) || !wealConnectedPeerMatchesIdentity(fd, ticket[@"companion"]))
                        finalResult = WEALLoaderConnectResult::wrongPeer;
                    else {
                        weal::CallsiteResult installed;
                        session = WEALLoaderOpenChannel(fd, [ticket[@"companion"][@"pid"] intValue],
                            ticket[@"bootstrap_key"], snapshot, sender, &installed);
                        if (!session) finalResult = WEALLoaderConnectResult::unavailable;
                    }
                    close(fd);
                }
                completion(session, finalResult);
            });
        }
    });
    return YES;
}
