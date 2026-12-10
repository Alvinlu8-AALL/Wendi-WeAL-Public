#import "prepared-launch.h"
#import "prepared-target.h"
#import "capture-listener.h"
#import "peer-identity.h"
#import "recovery-endpoint.h"
#import <AppKit/AppKit.h>
#include <arpa/inet.h>
#include <cerrno>
#include <fcntl.h>
#include <poll.h>
#include <spawn.h>
#include <sys/socket.h>
#include <sys/wait.h>
#include <unistd.h>
#include <string>
#include <vector>

namespace {
NSString *endpointFailureReason(NSError *error, BOOL groupDirectory) {
    if (!groupDirectory) return @"capture_endpoint_unavailable";
    if ([error.domain isEqual:WEALCaptureListenerErrorDomain] &&
        [error.userInfo[WEALCaptureListenerErrorStageKey] isEqual:@"directory"] &&
        (error.code == EPERM || error.code == EACCES)) return @"ipc_group_access_denied";
    return @"ipc_group_endpoint_unavailable";
}

bool writeInvitation(int socket, NSDictionary *invitation) {
    NSData *body = [NSJSONSerialization dataWithJSONObject:invitation options:0 error:nullptr];
    if (!body.length || body.length > 4096) return false;
    uint32_t length = htonl(static_cast<uint32_t>(body.length));
    NSMutableData *frame = [NSMutableData dataWithBytes:&length length:sizeof(length)];
    [frame appendData:body];
    const auto *bytes = static_cast<const uint8_t *>(frame.bytes);
    size_t remaining = frame.length;
    NSTimeInterval deadline = NSProcessInfo.processInfo.systemUptime + 1;
    while (remaining) {
        ssize_t count = send(socket, bytes, remaining, 0);
        if (count > 0) { bytes += count; remaining -= static_cast<size_t>(count); continue; }
        if (count < 0 && errno == EINTR) continue;
        NSTimeInterval left = deadline - NSProcessInfo.processInfo.systemUptime;
        if (count >= 0 || (errno != EAGAIN && errno != EWOULDBLOCK) || left <= 0) return false;
        pollfd ready = {socket, POLLOUT, 0};
        int result = poll(&ready, 1, static_cast<int>(left * 1000) + 1);
        if (result < 0 && errno == EINTR) continue;
        if (result <= 0 || !(ready.revents & POLLOUT)) return false;
    }
    return true;
}

NSDictionary *readDirectoryReply(int socket) {
    uint32_t header = 0;
    NSMutableData *body = nil;
    size_t used = 0;
    NSTimeInterval deadline = NSProcessInfo.processInfo.systemUptime + 10;
    while (NSProcessInfo.processInfo.systemUptime < deadline) {
        void *buffer = body ? body.mutableBytes : &header;
        size_t length = body ? body.length : sizeof(header);
        ssize_t count = recv(socket, static_cast<uint8_t *>(buffer) + used, length - used, 0);
        if (count > 0) {
            used += static_cast<size_t>(count);
            if (used != length) continue;
            used = 0;
            if (body) {
                id value = [NSJSONSerialization JSONObjectWithData:body options:0 error:nullptr];
                return [value isKindOfClass:NSDictionary.class] ? value : nil;
            }
            uint32_t size = ntohl(header);
            if (!size || size > 4096) return nil;
            body = [NSMutableData dataWithLength:size];
            continue;
        }
        if (count < 0 && errno == EINTR) continue;
        if (count >= 0 || (errno != EAGAIN && errno != EWOULDBLOCK)) return nil;
        NSTimeInterval remaining = deadline - NSProcessInfo.processInfo.systemUptime;
        if (remaining <= 0) return nil;
        pollfd pending = {socket, POLLIN, 0};
        int ready = poll(&pending, 1, static_cast<int>(remaining * 1000) + 1);
        if (ready < 0 && errno == EINTR) continue;
        if (ready <= 0 || !(pending.revents & POLLIN)) return nil;
    }
    return nil;
}

#if defined(__arm64__)
void reapWhenExited(pid_t child) {
    // Keep only the process-exit source alive, not the launcher/client objects.
    __block dispatch_source_t watch = dispatch_source_create(DISPATCH_SOURCE_TYPE_PROC,
        static_cast<uintptr_t>(child), DISPATCH_PROC_EXIT, dispatch_get_global_queue(QOS_CLASS_UTILITY, 0));
    if (!watch) return;
    dispatch_source_set_event_handler(watch, ^{
        int status;
        while (waitpid(child, &status, WNOHANG) < 0 && errno == EINTR) {}
        dispatch_source_cancel(watch);
        watch = nil;
    });
    dispatch_resume(watch);
}
#endif
}

@implementation WEALPreparedLaunch {
    int _control;
    pid_t _pid;
    NSURL *_bundle;
    NSString *_sha256;
    WEALDesktopTarget *_target;
    id<WEALPersonalSource> _source;
    BOOL _closed;
    BOOL _usesGroupDirectory;
    NSURL *_groupDirectory;
    NSURL *_recoveryDirectory;
}
- (instancetype)initWithApprovedBundle:(NSURL *)bundle mainSHA256:(NSString *)sha256 error:(NSString **)reason {
    return [self initWithApprovedBundle:bundle mainSHA256:sha256 onlyInstance:nil error:reason];
}
- (instancetype)initWithApprovedBundle:(NSURL *)bundle mainSHA256:(NSString *)sha256
                         onlyInstance:(NSDictionary *)instance error:(NSString **)reason {
    return [self initWithApprovedBundle:bundle mainSHA256:sha256 onlyInstance:instance recoveryDirectory:nil error:reason];
}
- (instancetype)initWithApprovedBundle:(NSURL *)bundle mainSHA256:(NSString *)sha256
                         onlyInstance:(NSDictionary *)instance recoveryDirectory:(NSURL *)recovery
                                error:(NSString **)reason {
    if (!(self = [super init])) return nil;
    _control = -1;
    if (reason) *reason = @"launch_unavailable";
    if (!NSThread.isMainThread) return nil;
#if !defined(__arm64__)
    (void)bundle; (void)sha256; (void)instance; (void)recovery;
    if (reason) *reason = @"architecture_unsupported";
    return nil;
#else
    NSDictionary *approved = [WEALDesktopTarget approvedPreparedClientAtURL:bundle mainSHA256:sha256];
    NSDictionary *own = wealOwnCompanionIdentity();
    NSDictionary *code = approved[@"manifest"][@"companion_code"];
    if (!approved || !own || ![code isKindOfClass:NSDictionary.class] ||
        ![own[@"identifier"] isEqual:code[@"identifier"]] || ![own[@"code_hash"] isEqual:code[@"code_hash"]]) {
        if (reason) *reason = @"prepared_companion_mismatch";
        return nil;
    }
    // The client's sandbox must be able to inspect this exact host on disk.
    // Moving an unchanged host to a new app directory keeps its cdhash, but
    // leaves an older copy's read-only path exception pointing at the old app.
    if ([approved[@"manifest"][@"ipc_directory_protocol"] isEqual:@1]) {
        id paths = approved[@"manifest"][@"added_entitlements"]
            [@"com.apple.security.temporary-exception.files.absolute-path.read-only"];
        if ([paths isKindOfClass:NSString.class]) paths = @[paths];
        NSString *executable = NSProcessInfo.processInfo.arguments.firstObject;
        NSString *directory = [executable.stringByResolvingSymlinksInPath.stringByDeletingLastPathComponent
            stringByAppendingString:@"/"];
        BOOL readable = NO;
        for (id entry in [paths isKindOfClass:NSArray.class] ? paths : @[]) {
            if (![entry isKindOfClass:NSString.class] || ![entry isAbsolutePath]) continue;
            NSString *allowed = [[entry stringByResolvingSymlinksInPath] stringByAppendingString:@"/"];
            if ([directory hasPrefix:allowed]) { readable = YES; break; }
        }
        if (!readable) {
            if (reason) *reason = @"prepared_companion_mismatch";
            return nil;
        }
    }
    _bundle = approved[@"bundle_url"]; _sha256 = [sha256 copy];
    _usesGroupDirectory = [approved[@"manifest"][@"ipc_directory_protocol"] isEqual:@1];
    NSArray<NSRunningApplication *> *running = [NSRunningApplication runningApplicationsWithBundleIdentifier:@"com.tencent.xinWeChat"];
    if (instance || running.count) {
        // Only a sealed copy at the approved path may be adopted. Never quit,
        // patch, or fall back to the currently running Tencent-signed original.
        if (reason) *reason = @"client_already_running";
        if (running.count != 1) return nil;
        _pid = running[0].processIdentifier;
        _target = [WEALDesktopTarget preparedTargetWithPID:_pid bundleURL:_bundle expectedMainSHA256:_sha256 error:reason];
        if (!_target || (instance && ![_target.instance isEqual:instance])) return nil;
        // New AppGroup copies need metadata from their authenticated first
        // connection. Only older non-AppGroup copies use the legacy endpoint.
        if (_usesGroupDirectory) {
            if (!recovery.isFileURL) { if (reason) *reason = @"recovery_unavailable"; return nil; }
            _control = wealConnectRecoveryControlInDirectory(_target, recovery);
            if (_control >= 0) _recoveryDirectory = recovery;
        } else if (!recovery) _control = wealConnectRecoveryControl(_target);
        if (_control < 0) { if (reason) *reason = @"recovery_unavailable"; return nil; }
        if (reason) *reason = nil;
        return self;
    }
    int pair[2];
    if (socketpair(AF_UNIX, SOCK_STREAM, 0, pair)) return nil;
    _control = pair[0];
    // Keep the source of dup2 away from stdio and the reserved child fd 3.
    int child = fcntl(pair[1], F_DUPFD_CLOEXEC, 4);
    ::close(pair[1]);
    int one = 1;
    if (child < 0 || fcntl(_control, F_SETFD, FD_CLOEXEC) || fcntl(_control, F_SETFL, O_NONBLOCK) ||
        setsockopt(_control, SOL_SOCKET, SO_NOSIGPIPE, &one, sizeof(one))) {
        if (child >= 0) ::close(child);
        return nil;
    }
    posix_spawn_file_actions_t actions;
    posix_spawnattr_t attributes;
    int status = posix_spawn_file_actions_init(&actions);
    if (status) { ::close(child); return nil; }
    status = posix_spawnattr_init(&attributes);
    if (status) { posix_spawn_file_actions_destroy(&actions); ::close(child); return nil; }
    status = posix_spawnattr_setflags(&attributes, POSIX_SPAWN_CLOEXEC_DEFAULT);
    if (!status) status = posix_spawn_file_actions_addopen(&actions, STDIN_FILENO, "/dev/null", O_RDONLY, 0);
    if (!status) status = posix_spawn_file_actions_addopen(&actions, STDOUT_FILENO, "/dev/null", O_WRONLY, 0);
    if (!status) status = posix_spawn_file_actions_addopen(&actions, STDERR_FILENO, "/dev/null", O_WRONLY, 0);
    if (!status) status = posix_spawn_file_actions_adddup2(&actions, child, 3);
    if (!status) status = posix_spawn_file_actions_addclose(&actions, child);
    std::vector<std::string> environment;
    // Do not forward model credentials, DYLD options, or arbitrary app state.
    NSDictionary *inherited = NSProcessInfo.processInfo.environment;
    for (NSString *key in @[@"HOME", @"USER", @"LOGNAME", @"TMPDIR", @"PATH", @"LANG", @"LC_CTYPE", @"__CF_USER_TEXT_ENCODING"]) {
        NSString *value = inherited[key];
        if ([value isKindOfClass:NSString.class]) environment.emplace_back([[key stringByAppendingFormat:@"=%@", value] UTF8String]);
    }
    environment.emplace_back("WEAL_CAPTURE_CONTROL_FD=3");
    std::vector<char *> envp;
    for (auto &value : environment) envp.push_back(value.data());
    envp.push_back(nullptr);
    std::string executable([[_bundle URLByAppendingPathComponent:@"Contents/MacOS/WeChat"].path fileSystemRepresentation]);
    char *arguments[] = {executable.data(), nullptr};
    if (!status) status = posix_spawn(&_pid, executable.c_str(), &actions, &attributes, arguments, envp.data());
    posix_spawnattr_destroy(&attributes);
    posix_spawn_file_actions_destroy(&actions);
    ::close(child);
    if (status) { _pid = 0; return nil; }
    reapWhenExited(_pid);
    if (reason) *reason = nil;
    return self;
#endif
}
- (void)dealloc { [self close]; }
- (pid_t)pid { return _pid; }
- (WEALDesktopTarget *)target { return _target; }
- (NSURL *)recoveryDirectory { return _recoveryDirectory; }
- (void)close {
    _closed = YES;
    [_source close]; _source = nil;
    if (_control >= 0) { shutdown(_control, SHUT_RDWR); ::close(_control); _control = -1; }
}
- (id<WEALPersonalSource>)openSourceForConversations:(NSArray<NSString *> *)chats
                                         directory:(NSURL *)directory error:(NSString **)reason {
    if (reason) *reason = @"capture_unavailable";
    if (!NSThread.isMainThread || _closed || _control < 0 || _pid < 2) return nil;
    // A new local copy can spend more than ten seconds in system signature
    // assessment before AppKit registers its running application. Keep the
    // parent/control channel alive through that cold start; the separate
    // invitation still has its own short deadline after target verification.
    NSTimeInterval deadline = NSProcessInfo.processInfo.systemUptime + 30;
    while (!_target && NSProcessInfo.processInfo.systemUptime < deadline) {
        _target = [WEALDesktopTarget preparedTargetWithPID:_pid bundleURL:_bundle expectedMainSHA256:_sha256 error:nullptr];
        if (!_target) usleep(20000);
    }
    if (![_target isCurrent]) { if (reason) *reason = @"prepared_process_unverified"; [self close]; return nil; }
    if (_usesGroupDirectory && !_groupDirectory) {
        // Keep pathname Unix IPC and its kernel peer checks. Only its location
        // changes: the entitled client obtains the directory through Foundation.
        NSDictionary *request = @{@"version":@1, @"operation":@"ipc_directory",
            @"companion":wealOwnCompanionIdentity(), @"target_instance":_target.instance};
        NSDictionary *reply = writeInvitation(_control, request) ? readDirectoryReply(_control) : nil;
        NSDictionary *result = [reply[@"result"] isKindOfClass:NSDictionary.class] ? reply[@"result"] : nil;
        NSString *path = result[@"directory"];
        if (![reply[@"version"] isEqual:@1] || ![reply[@"operation"] isEqual:@"ipc_directory"] ||
            ![reply[@"target_instance"] isEqual:_target.instance] || ![_target isCurrent] ||
            ![result[@"group"] isEqual:@"5A4RE8SF68.com.tencent.xinWeChat"] ||
            ![path isKindOfClass:NSString.class] || !path.isAbsolutePath || path.length > 4096 ||
            ![path.lastPathComponent isEqual:result[@"group"]]) {
            if (reason) *reason = @"ipc_group_unavailable";
            [self close]; return nil;
        }
        _groupDirectory = [NSURL fileURLWithPath:path isDirectory:YES];
        NSString *available = result[@"recovery_directory"];
        if ([available isKindOfClass:NSString.class] && [available isEqual:path])
            _recoveryDirectory = _groupDirectory;
    }
    // The listener creates and removes only its own mode-0700 child directory.
    // The group root and all existing data remain untouched.
    NSError *listenerError = nil;
    WEALCaptureListener *listener = [[WEALCaptureListener alloc] initWithTarget:_target
        directory:_usesGroupDirectory ? _groupDirectory : directory error:&listenerError];
    if (!listener && reason) *reason = endpointFailureReason(listenerError, _usesGroupDirectory);
    if (!listener) return nil;
    NSMutableDictionary *invitation = [listener.invitation mutableCopy];
    invitation[@"expires_uptime"] = @(NSProcessInfo.processInfo.systemUptime + 10);
    [_source close]; _source = nil;
    if (!writeInvitation(_control, invitation)) { [listener close]; [self close]; return nil; }
    _source = [listener acceptSourceForConversations:chats timeout:10];
    if (_source && reason) *reason = nil;
    return _source;
}
@end
