#import "control.h"
#import "connect.h"
#import "../session/peer-identity.h"
#import "../session/recovery-endpoint.h"
#import "../capture/login_lifecycle.h"
#import "../capture/native_sender.h"
#import "../prepared-profile.h"
#import "weal-desktop-instance.h"
#include <arpa/inet.h>
#include <cerrno>
#include <cmath>
#include <cstdlib>
#include <fcntl.h>
#include <sys/socket.h>
#include <sys/un.h>
#include <sys/stat.h>
#include <os/log.h>
#include <cstring>
#include <poll.h>
#include <unistd.h>

@class WEALInheritedControl;
namespace {
WEALInheritedControl *control;
WEALCaptureLoginSnapshot nativeSnapshot;
id<WEALCaptureNativeSender> nativeSender;
void registerBindingWhenArmed();
void startRecoveryControl();
NSString *recoveryDirectoryForPeer();

// Fixed startup phases only: never log the invitation, account or chat data.
void startupStage(const char *phase, long detail = 0) {
    static os_log_t log = os_log_create("org.wendi.public.weal.native", "startup");
    os_log_with_type(log, OS_LOG_TYPE_DEFAULT, "%{public}s detail=%ld", phase, detail);
}

NSDictionary *sealedCompanionCode(void) {
    NSURL *bundle = NSBundle.mainBundle.bundleURL;
    if (!bundle.isFileURL) return nil;
    SecStaticCodeRef disk = nullptr;
    SecCodeRef live = nullptr;
    CFDictionaryRef diskInfo = nullptr, liveInfo = nullptr;
    OSStatus status = SecStaticCodeCreateWithPath((__bridge CFURLRef)bundle, kSecCSDefaultFlags, &disk);
    if (status == errSecSuccess) status = SecStaticCodeCheckValidity(disk, kSecCSStrictValidate, nullptr);
    if (status == errSecSuccess) status = SecCodeCopySelf(kSecCSDefaultFlags, &live);
    if (status == errSecSuccess) status = SecCodeCheckValidity(live, kSecCSDefaultFlags, nullptr);
    if (status == errSecSuccess) status = SecCodeCopySigningInformation(disk, kSecCSSigningInformation, &diskInfo);
    if (status == errSecSuccess) status = SecCodeCopySigningInformation(live, kSecCSSigningInformation, &liveInfo);
    NSDictionary *diskDetails = CFBridgingRelease(diskInfo), *liveDetails = CFBridgingRelease(liveInfo);
    if (disk) CFRelease(disk);
    if (live) CFRelease(live);
    NSData *expected = diskDetails[(__bridge NSString *)kSecCodeInfoUnique];
    if (status != errSecSuccess || ![expected isKindOfClass:NSData.class] ||
        ![expected isEqual:liveDetails[(__bridge NSString *)kSecCodeInfoUnique]]) {
        startupStage("prepared-signature-unavailable", status); return nil;
    }
    NSURL *path = [bundle URLByAppendingPathComponent:@"Contents/Resources/weal-prepared-client.json"];
    NSData *bytes = [NSData dataWithContentsOfURL:path];
    if (!bytes.length || bytes.length > 65536) return nil;
    NSDictionary *record = [NSJSONSerialization JSONObjectWithData:bytes options:0 error:nullptr];
    if (![record isKindOfClass:NSDictionary.class] || ![record[@"schema"] isEqual:@1] ||
        ![record[@"kind"] isEqual:@"weal-local-development-copy"] || !wealPreparedImageMatches(record) ||
        ![record[@"companion_code"] isKindOfClass:NSDictionary.class]) {
        startupStage("prepared-manifest-unavailable"); return nil;
    }
    return record[@"companion_code"];
}

NSDictionary *applicationGroupDirectory(void) {
    // Ask the OS from the entitled client itself. Never synthesize a container
    // path, add a vendor entitlement, or fall back when access is unavailable.
    SecCodeRef code = nullptr;
    CFDictionaryRef information = nullptr;
    OSStatus status = SecCodeCopySelf(kSecCSDefaultFlags, &code);
    if (status == errSecSuccess)
        status = SecCodeCopySigningInformation(code, kSecCSSigningInformation, &information);
    if (code) CFRelease(code);
    NSDictionary *details = CFBridgingRelease(information);
    id groups = details[(__bridge NSString *)kSecCodeInfoEntitlementsDict][@"com.apple.security.application-groups"];
    NSString *group = @"5A4RE8SF68.com.tencent.xinWeChat";
    if (status != errSecSuccess || ![groups isKindOfClass:NSArray.class] || ![groups containsObject:group])
        return @{@"error":@"ipc_group_unavailable"};
    NSURL *url = [NSFileManager.defaultManager containerURLForSecurityApplicationGroupIdentifier:group];
    if (!url.isFileURL) return @{@"error":@"ipc_group_unavailable"};
    return @{@"group":group, @"directory":url.path};
}

bool writeDirectoryReply(int socket, NSDictionary *result) {
    NSData *body = [NSJSONSerialization dataWithJSONObject:result options:0 error:nullptr];
    if (!body.length || body.length > 4096) return false;
    uint32_t length = htonl(static_cast<uint32_t>(body.length));
    NSMutableData *frame = [NSMutableData dataWithBytes:&length length:sizeof(length)];
    [frame appendData:body];
    const uint8_t *bytes = static_cast<const uint8_t *>(frame.bytes);
    size_t left = frame.length;
    NSTimeInterval deadline = NSProcessInfo.processInfo.systemUptime + 1;
    while (left) {
        ssize_t count = send(socket, bytes, left, MSG_NOSIGNAL);
        if (count > 0) { bytes += count; left -= static_cast<size_t>(count); continue; }
        if (count < 0 && errno == EINTR) continue;
        if (count >= 0 || (errno != EAGAIN && errno != EWOULDBLOCK)) return false;
        NSTimeInterval remaining = deadline - NSProcessInfo.processInfo.systemUptime;
        if (remaining <= 0) return false;
        pollfd pending = {socket, POLLOUT, 0};
        int ready = poll(&pending, 1, static_cast<int>(remaining * 1000) + 1);
        if (ready < 0 && errno == EINTR) continue;
        if (ready <= 0 || !(pending.revents & POLLOUT)) return false;
    }
    return true;
}
}

@interface WEALInheritedControl : NSObject
- (instancetype)initWithOwnedSocket:(int)socket;
- (instancetype)initWithOwnedSocket:(int)socket recovery:(BOOL)recovery;
@property(nonatomic, readonly) BOOL closed;
- (BOOL)start;
- (BOOL)readInvitation;
- (void)tryConnect;
- (void)close;
- (void)loginEnded:(NSDictionary *)scope;
@end

static void inheritedReady(CFFileDescriptorRef fd, CFOptionFlags, void *context) {
    @autoreleasepool {
        WEALInheritedControl *owner = (__bridge WEALInheritedControl *)context;
        if ([owner readInvitation]) CFFileDescriptorEnableCallBacks(fd, kCFFileDescriptorReadCallBack);
        else [owner close];
    }
}

@implementation WEALInheritedControl {
    int _socket;
    NSDictionary *_parent, *_pending;
    WEALCaptureSession *_session;
    CFFileDescriptorRef _descriptor;
    CFRunLoopSourceRef _source;
    NSTimer *_timer;
    uint32_t _header;
    size_t _used;
    NSMutableData *_body;
    uint64_t _generation;
    BOOL _closed, _connecting;
}
- (void)loginEnded:(NSDictionary *)scope { [_session loginEndedForScope:scope]; }
- (instancetype)initWithOwnedSocket:(int)socket {
    return [self initWithOwnedSocket:socket recovery:NO];
}
- (BOOL)closed { return _closed; }
- (instancetype)initWithOwnedSocket:(int)socket recovery:(BOOL)recovery {
    if (!(self = [super init])) { ::close(socket); return nil; }
    _socket = socket;
    NSDictionary *code = sealedCompanionCode();
    pid_t peer = 0; socklen_t size = sizeof(peer);
    if (!NSThread.isMainThread || !code || getsockopt(socket, SOL_LOCAL, LOCAL_PEERPID, &peer, &size) ||
        size != sizeof(peer) || (!recovery && peer != getppid()) || peer < 2) {
        startupStage("control-parent-unavailable"); return nil;
    }
    uint64_t started = wealProcessStartMicros(peer);
    if (!started || !code[@"identifier"] || !code[@"code_hash"]) return nil;
    _parent = @{@"pid":@(peer), @"started_us":@(started), @"identifier":code[@"identifier"], @"code_hash":code[@"code_hash"]};
    // The socketpair's peer is the creator/parent, not a claimed child PID.
    // The separate capture socket authenticates the client in the other direction.
    if (!wealConnectedPeerMatchesIdentity(socket, _parent)) {
        startupStage("control-code-identity-unavailable"); return nil;
    }
    int flags = fcntl(socket, F_GETFL);
    if (flags < 0 || fcntl(socket, F_SETFL, flags | O_NONBLOCK)) return nil;
    return self;
}
- (void)dealloc { [self close]; }
- (BOOL)start {
    if (_closed || _descriptor) return NO;
    CFFileDescriptorContext context = {0, (__bridge void *)self, nullptr, nullptr, nullptr};
    _descriptor = CFFileDescriptorCreate(nullptr, _socket, false, inheritedReady, &context);
    if (!_descriptor) return NO;
    _source = CFFileDescriptorCreateRunLoopSource(nullptr, _descriptor, 0);
    if (!_source) return NO;
    CFRunLoopAddSource(CFRunLoopGetMain(), _source, kCFRunLoopDefaultMode);
    CFFileDescriptorEnableCallBacks(_descriptor, kCFFileDescriptorReadCallBack);
    __weak WEALInheritedControl *weakSelf = self;
    _timer = [NSTimer scheduledTimerWithTimeInterval:0.25 repeats:YES block:^(NSTimer *) {
        [weakSelf tryConnect];  // Only pending transport state; never polls a login.
    }];
    return YES;
}
- (void)close {
    _closed = YES; _generation++; _pending = nil; _body = nil;
    [_session close]; _session = nil;
    [_timer invalidate]; _timer = nil;
    if (_descriptor) { CFFileDescriptorInvalidate(_descriptor); CFRelease(_descriptor); _descriptor = nullptr; }
    if (_source) {
        CFRunLoopRemoveSource(CFRunLoopGetMain(), _source, kCFRunLoopDefaultMode);
        CFRelease(_source); _source = nullptr;
    }
    if (_socket >= 0) { ::close(_socket); _socket = -1; }
}
- (BOOL)readInvitation {
    if (_closed) return NO;
    for (;;) {
        void *buffer = _body ? _body.mutableBytes : &_header;
        size_t length = _body ? _body.length : sizeof(_header);
        ssize_t count = recv(_socket, static_cast<uint8_t *>(buffer) + _used, length - _used, 0);
        if (count < 0 && errno == EINTR) continue;
        if (count < 0 && (errno == EAGAIN || errno == EWOULDBLOCK)) return YES;
        if (count <= 0) return NO;
        _used += static_cast<size_t>(count);
        if (_used != length) return YES;
        _used = 0;
        if (!_body) {
            uint32_t size = ntohl(_header);
            if (!size || size > 4096) return NO;
            _body = [NSMutableData dataWithLength:size];
            continue;
        }
        NSDictionary *ticket = [NSJSONSerialization JSONObjectWithData:_body options:0 error:nullptr];
        _body = nil;
        if ([ticket isKindOfClass:NSDictionary.class] && [ticket[@"operation"] isEqual:@"ipc_directory"]) {
            NSDictionary *instance = ticket[@"target_instance"];
            if (![ticket[@"version"] isEqual:@1] || ![ticket[@"companion"] isEqual:_parent] ||
                !wealConnectedPeerMatchesIdentity(_socket, _parent) ||
                ![instance isKindOfClass:NSDictionary.class] || [instance[@"pid"] intValue] != getpid() ||
                [instance[@"started_us"] unsignedLongLongValue] != wealProcessStartMicros(getpid())) return NO;
            NSMutableDictionary *result = [applicationGroupDirectory() mutableCopy];
            NSString *recovery = recoveryDirectoryForPeer();
            if (recovery) result[@"recovery_directory"] = recovery;
            startupStage(result[@"directory"] ? "ipc-directory-available" : "ipc-directory-unavailable");
            if (!writeDirectoryReply(_socket, @{@"version":@1, @"operation":@"ipc_directory",
                @"target_instance":instance, @"result":result})) return NO;
            continue;
        }
        if (!wealCaptureInvitationValid(ticket) || ![ticket[@"companion"] isEqual:_parent] ||
            !wealConnectedPeerMatchesIdentity(_socket, _parent)) return NO;
        id expires = ticket[@"expires_uptime"];
        if (![expires isKindOfClass:NSNumber.class] || !std::isfinite([expires doubleValue]) ||
            [expires doubleValue] > NSProcessInfo.processInfo.systemUptime + 30) return NO;
        NSDictionary *instance = ticket[@"target_instance"];
        if ([instance[@"pid"] intValue] != getpid() ||
            [instance[@"started_us"] unsignedLongLongValue] != wealProcessStartMicros(getpid())) return NO;
        _generation++;
        [_session close]; _session = nil;
        _pending = ticket;
        startupStage("invitation-received", static_cast<long>(WEALLoaderGetState()));
        [self tryConnect];
        return YES;
    }
}
- (void)tryConnect {
    if (_closed || !_pending) return;
    if ([_pending[@"expires_uptime"] doubleValue] <= NSProcessInfo.processInfo.systemUptime) {
        startupStage("invitation-expired", static_cast<long>(WEALLoaderGetState()));
        _pending = nil; return;
    }
    // The first main-loop block can run before libwxld loads the core. Wait
    // for the already-installed lifecycle binding, without retrying patches
    // or querying a login. This also allows a channel on the login screen.
    registerBindingWhenArmed();
    if (_connecting || !nativeSnapshot || WEALLoaderGetState() != WEALLoaderState::armed) return;
    NSDictionary *invitation = _pending;
    _pending = nil; _connecting = YES;
    uint64_t generation = _generation;
    __weak WEALInheritedControl *weakSelf = self;
    BOOL accepted = WEALLoaderConnectInvitation(invitation, nativeSnapshot, nativeSender,
        ^(WEALCaptureSession *session, WEALLoaderConnectResult result) {
            startupStage("channel-result", static_cast<long>(result));
            WEALInheritedControl *owner = weakSelf;
            if (!owner) { [session close]; return; }
            owner->_connecting = NO;
            if (owner->_closed || generation != owner->_generation ||
                [invitation[@"expires_uptime"] doubleValue] <= NSProcessInfo.processInfo.systemUptime) [session close];
            else owner->_session = session;
            [owner tryConnect];
        });
    if (!accepted) _connecting = NO;
}
@end

// Created only by a successfully authenticated prepared-client startup. It
// reads no account, retains no subscription, and accepts only the exact
// companion code sealed into this copy. An active controller cannot be stolen.
@interface WEALRecoveryControl : NSObject
- (BOOL)start;
- (void)acceptAvailable;
@property(nonatomic, readonly) NSString *directory;
@end
static WEALRecoveryControl *recoveryControl;
static void recoveryReady(CFFileDescriptorRef fd, CFOptionFlags, void *context) {
    @autoreleasepool {
        [(__bridge WEALRecoveryControl *)context acceptAvailable];
        CFFileDescriptorEnableCallBacks(fd, kCFFileDescriptorReadCallBack);
    }
}
@implementation WEALRecoveryControl {
    int _listener;
    NSString *_path;
    CFFileDescriptorRef _descriptor;
    CFRunLoopSourceRef _source;
    NSString *_directory;
}
- (instancetype)init { if ((self = [super init])) _listener = -1; return self; }
- (BOOL)start {
    if (!NSThread.isMainThread || _descriptor || !sealedCompanionCode()) return NO;
    uint64_t born = wealProcessStartMicros(getpid());
    NSString *base = applicationGroupDirectory()[@"directory"];
    if (!base) return NO;
    _path = wealRecoverySocketPathInDirectory(@{@"pid":@(getpid()), @"started_us":@(born)},
        [NSURL fileURLWithPath:base isDirectory:YES], YES);
    if (!_path) return NO;
    sockaddr_un address = {};
    address.sun_family = AF_UNIX; address.sun_len = sizeof(address);
    if (std::strlen(_path.fileSystemRepresentation) >= sizeof(address.sun_path)) return NO;
    std::strcpy(address.sun_path, _path.fileSystemRepresentation);
    _listener = socket(AF_UNIX, SOCK_STREAM, 0);
    if (_listener < 0 || fcntl(_listener, F_SETFD, FD_CLOEXEC) || fcntl(_listener, F_SETFL, O_NONBLOCK) ||
        bind(_listener, reinterpret_cast<sockaddr *>(&address), sizeof(address))) { _path = nil; return NO; }
    if (chmod(address.sun_path, 0600) || listen(_listener, 4)) return NO;
    CFFileDescriptorContext context = {0, (__bridge void *)self, nullptr, nullptr, nullptr};
    _descriptor = CFFileDescriptorCreate(nullptr, _listener, false, recoveryReady, &context);
    if (!_descriptor) return NO;
    _source = CFFileDescriptorCreateRunLoopSource(nullptr, _descriptor, 0);
    if (!_source) return NO;
    CFRunLoopAddSource(CFRunLoopGetMain(), _source, kCFRunLoopDefaultMode);
    CFFileDescriptorEnableCallBacks(_descriptor, kCFFileDescriptorReadCallBack);
    _directory = base;
    return YES;
}
- (NSString *)directory { return _directory; }
- (void)acceptAvailable {
    // Bound the work per main-runloop turn even if another local process floods
    // connection attempts. initWithOwnedSocket verifies UID, PID birth and cdhash.
    for (unsigned attempt = 0; attempt < 8; ++attempt) {
        int fd = accept(_listener, nullptr, nullptr);
        if (fd < 0) return;
        if ((control && !control.closed) || fcntl(fd, F_SETFD, FD_CLOEXEC)) { ::close(fd); continue; }
        WEALInheritedControl *next = [[WEALInheritedControl alloc] initWithOwnedSocket:fd recovery:YES];
        if (!next || ![next start]) { [next close]; continue; }
        control = next;
    }
}
- (void)dealloc {
    if (_descriptor) { CFFileDescriptorInvalidate(_descriptor); CFRelease(_descriptor); }
    if (_source) { CFRunLoopRemoveSource(CFRunLoopGetMain(), _source, kCFRunLoopDefaultMode); CFRelease(_source); }
    if (_listener >= 0) ::close(_listener);
    if (_path) unlink(_path.fileSystemRepresentation);
}
@end

extern "C" BOOL WEALLoaderRegisterNativeBinding(WEALCaptureLoginSnapshot snapshot, id<WEALCaptureNativeSender> sender) {
    if (!NSThread.isMainThread || !snapshot || nativeSnapshot || WEALLoaderGetState() != WEALLoaderState::armed) return NO;
    nativeSnapshot = [snapshot copy]; nativeSender = sender;
    [control tryConnect];
    return YES;
}

namespace {
void startRecoveryControl() {
    if (recoveryControl || !control || control.closed) return;
    recoveryControl = [WEALRecoveryControl new];
    if (![recoveryControl start]) recoveryControl = nil;
    startupStage(recoveryControl ? "recovery-ready" : "recovery-unavailable");
}
NSString *recoveryDirectoryForPeer() { return recoveryControl.directory; }
void registerBindingWhenArmed() {
    if (!control || nativeSnapshot || !wealLoginLifecycleArmed()) return;
    // Registration stores the callback; only an authenticated status/account
    // request invokes it. A sender remains nil on receive/login-only profiles.
    if (!WEALLoaderRegisterNativeBinding(^{ return wealNativeLoginSnapshot(); }, wealNativeSender())) return;
    startupStage("binding-registered");
    wealSetLoginEndedObserver(^(NSDictionary *scope) {
        dispatch_async(dispatch_get_main_queue(), ^{ [control loginEnded:scope]; });
    });
}
}

void wealScheduleInheritedControl(void) {
    const char *text = getenv("WEAL_CAPTURE_CONTROL_FD");
    if (!text || !*text) return;
    char *end = nullptr;
    errno = 0;
    long inherited = strtol(text, &end, 10);
    bool valid = !errno && end && !*end && inherited >= 3 && inherited <= 1024;
    unsetenv("WEAL_CAPTURE_CONTROL_FD");
    if (!valid) return;
    int owned = fcntl(static_cast<int>(inherited), F_DUPFD_CLOEXEC, 3);
    ::close(static_cast<int>(inherited));
    if (owned < 0) return;
    CFRunLoopPerformBlock(CFRunLoopGetMain(), kCFRunLoopDefaultMode, ^{
        @autoreleasepool {
            if (control) { ::close(owned); return; }
            startupStage("main-loop-ready", static_cast<long>(WEALLoaderGetState()));
            control = [[WEALInheritedControl alloc] initWithOwnedSocket:owned];
            if (control && ![control start]) [control close];
            startupStage(control && !control.closed ? "control-ready" : "control-unavailable");
            startRecoveryControl();
            registerBindingWhenArmed();
        }
    });
    CFRunLoopWakeUp(CFRunLoopGetMain());
}
