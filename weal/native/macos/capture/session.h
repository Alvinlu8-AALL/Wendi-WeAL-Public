#pragma once
#import "network_capture.h"
#import "event_stream.h"
#import "send_gate.h"
#import "native_download.h"

// Must return independently observed self_id, login_session_id (UUID), and
// desktop_instance {pid, started_us}, or nil when unknown. Callable on the
// native message thread: synchronise with the client's real login commit point.
// An account getter alone is NOT this provider. Never mint an epoch on IPC open.

// The loader retains this object and the loaded forwarding library until exit.
// No constructor patches instructions, opens another process, or reads a login.
// Requires a dedicated inherited socket from an approved launcher, authenticated
// by kernel PID/UID plus a one-use 32-byte hex bootstrap key delivered privately.
// The caller must also authenticate the launcher's code identity before init.
@interface WEALCaptureSession : NSObject
- (instancetype)init NS_UNAVAILABLE;
+ (instancetype)new NS_UNAVAILABLE;
- (instancetype)initWithSocket:(int)socket peerPID:(pid_t)peer bootstrapKey:(NSString *)key
                 loginSnapshot:(WEALCaptureLoginSnapshot)snapshot;
- (instancetype)initWithSocket:(int)socket peerPID:(pid_t)peer bootstrapKey:(NSString *)key
                 loginSnapshot:(WEALCaptureLoginSnapshot)snapshot sendGate:(WEALCaptureSendGate *)gate;
// Main run loop. Installs only the IPC reader; never installs the network hook.
- (BOOL)start;
@property(nonatomic, readonly, getter=isClosed) BOOL closed;
// Forward the stable object from the installed capture observer. Reads no
// object bytes before an authenticated, scoped, nonempty chat subscription.
- (BOOL)receiveMessage:(void *)message image:(uintptr_t)image mode:(int)mode reader:(weal_read_bytes)reader;
- (BOOL)receiveSentMessage:(void *)message image:(uintptr_t)image reader:(weal_read_bytes)reader;
// Internal native-original adapter entry. Copies only the routed original;
// credentials stay in this process. YES can mean queued for main-thread
// admission, not downloaded or delivered. Pinned image/video/file adapters use it.
- (BOOL)receiveNativeAttachment:(const WEALNativeAttachment &)original header:(NSDictionary *)header;
// Invoke AFTER the native login source invalidates that exact old generation.
// A failed snapshot/temporary offline state alone must not call this method.
- (void)loginEndedForScope:(NSDictionary *)scope;
- (void)close;
@end
