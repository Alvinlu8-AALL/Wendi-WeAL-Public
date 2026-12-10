#import "recovery-endpoint.h"
#include <CommonCrypto/CommonDigest.h>
#include <cerrno>
#include <cstring>
#include <fcntl.h>
#include <poll.h>
#include <sys/socket.h>
#include <sys/stat.h>
#include <sys/un.h>
#include <unistd.h>

NSString *wealRecoverySocketPath(NSDictionary *instance, BOOL createDirectory) {
    id pid = instance[@"pid"], started = instance[@"started_us"];
    if (![pid isKindOfClass:NSNumber.class] || ![started isKindOfClass:NSNumber.class] ||
        [pid longLongValue] < 2 || [pid longLongValue] > INT32_MAX || [started longLongValue] <= 0 ||
        [pid doubleValue] != [pid longLongValue] || [started doubleValue] != [started longLongValue]) return nil;
    NSString *directory = [NSString stringWithFormat:@"/private/tmp/weal-recovery-%u", geteuid()];
    if (createDirectory && mkdir(directory.fileSystemRepresentation, 0700) && errno != EEXIST) return nil;
    int fd = open(directory.fileSystemRepresentation, O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC);
    struct stat info = {};
    BOOL valid = fd >= 0 && fstat(fd, &info) == 0 && S_ISDIR(info.st_mode) &&
        info.st_uid == geteuid() && (info.st_mode & 0777) == 0700;
    if (fd >= 0) close(fd);
    if (!valid) return nil;
    return [directory stringByAppendingPathComponent:[NSString stringWithFormat:@"%d-%llu.sock",
        [pid intValue], [started unsignedLongLongValue]]];
}

NSString *wealRecoverySocketPathInDirectory(NSDictionary *instance, NSURL *base, BOOL createDirectory) {
    id pid = instance[@"pid"], started = instance[@"started_us"];
    if (![pid isKindOfClass:NSNumber.class] || ![started isKindOfClass:NSNumber.class] ||
        [pid longLongValue] < 2 || [pid longLongValue] > INT32_MAX || [started longLongValue] <= 0 ||
        [pid doubleValue] != [pid longLongValue] || [started doubleValue] != [started longLongValue] ||
        !base.isFileURL || ![base.lastPathComponent isEqual:@"5A4RE8SF68.com.tencent.xinWeChat"]) return nil;
    base = base.URLByResolvingSymlinksInPath.URLByStandardizingPath;
    NSString *directory = [base.path stringByAppendingPathComponent:@".wr"];
    if (createDirectory && mkdir(directory.fileSystemRepresentation, 0700) && errno != EEXIST) return nil;
    int fd = open(directory.fileSystemRepresentation, O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC);
    struct stat info = {};
    BOOL valid = fd >= 0 && fstat(fd, &info) == 0 && S_ISDIR(info.st_mode) &&
        info.st_uid == geteuid() && (info.st_mode & 0777) == 0700;
    if (fd >= 0) close(fd);
    if (!valid) return nil;
    NSData *stamp = [[NSString stringWithFormat:@"%d-%llu", [pid intValue], [started unsignedLongLongValue]]
        dataUsingEncoding:NSUTF8StringEncoding];
    unsigned char digest[CC_SHA256_DIGEST_LENGTH];
    CC_SHA256(stamp.bytes, static_cast<CC_LONG>(stamp.length), digest);
    NSMutableString *name = [NSMutableString new];
    for (unsigned index = 0; index < 8; ++index) [name appendFormat:@"%02x", digest[index]];
    NSString *path = [directory stringByAppendingPathComponent:name];
    return strlen(path.fileSystemRepresentation) < sizeof(sockaddr_un{}.sun_path) ? path : nil;
}

static int connectRecoveryControl(WEALDesktopTarget *target, NSString *path) {
    if (![target isCurrent]) return -1;
    struct stat info = {};
    if (!path || lstat(path.fileSystemRepresentation, &info) || !S_ISSOCK(info.st_mode) ||
        info.st_uid != geteuid() || (info.st_mode & 0777) != 0600) return -1;
    sockaddr_un address = {};
    address.sun_family = AF_UNIX; address.sun_len = sizeof(address);
    if (strlen(path.fileSystemRepresentation) >= sizeof(address.sun_path)) return -1;
    strcpy(address.sun_path, path.fileSystemRepresentation);
    int fd = socket(AF_UNIX, SOCK_STREAM, 0), one = 1;
    bool valid = fd >= 0 && fcntl(fd, F_SETFD, FD_CLOEXEC) == 0 && fcntl(fd, F_SETFL, O_NONBLOCK) == 0 &&
        setsockopt(fd, SOL_SOCKET, SO_NOSIGPIPE, &one, sizeof(one)) == 0;
    if (valid && connect(fd, reinterpret_cast<sockaddr *>(&address), sizeof(address))) {
        valid = errno == EINPROGRESS || errno == EAGAIN;
        pollfd wait = {fd, POLLOUT, 0};
        int ready;
        do { ready = valid ? poll(&wait, 1, 2000) : -1; } while (ready < 0 && errno == EINTR);
        int error = 0; socklen_t size = sizeof(error);
        valid = ready > 0 && (wait.revents & POLLOUT) && !getsockopt(fd, SOL_SOCKET, SO_ERROR, &error, &size) && !error;
    }
    pid_t peer = 0; socklen_t size = sizeof(peer); uid_t user; gid_t group;
    valid = valid && !getsockopt(fd, SOL_LOCAL, LOCAL_PEERPID, &peer, &size) && size == sizeof(peer) &&
        peer == target.pid && !getpeereid(fd, &user, &group) && user == geteuid() && [target isCurrent];
    if (!valid) { if (fd >= 0) close(fd); return -1; }
    return fd;
}

int wealConnectRecoveryControl(WEALDesktopTarget *target) {
    return connectRecoveryControl(target, wealRecoverySocketPath(target.instance, NO));
}

int wealConnectRecoveryControlInDirectory(WEALDesktopTarget *target, NSURL *directory) {
    return connectRecoveryControl(target, wealRecoverySocketPathInDirectory(target.instance, directory, NO));
}
