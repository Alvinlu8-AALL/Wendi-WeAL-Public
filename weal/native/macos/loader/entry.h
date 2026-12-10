#pragma once
#import "../capture/bootstrap.h"

// Loading is an explicitly prepared-copy operation. The standard Tencent
// application and currently running process are not selected or modified here.
enum class WEALLoaderState : uint32_t {
    waitingForImage = 0,
    armed = 1,
    imageAlreadyLoaded = 2,
    unsupportedImage = 3,
    wrongThread = 4,
    cannotPin = 5,
    patchFailed = 6,
    unsupportedArchitecture = 7,
    ignoredProcess = 8
};

// Process-local status, not evidence of an account, subscription, or message.
extern "C" WEALLoaderState WEALLoaderGetState(void);

// Called by the version binding AFTER native initialization and independent
// login observation. Peers must be authenticated by the caller before opening
// this channel. Reuses the early forwarding hook, including on reconnection.
// A nil/unknown snapshot cannot manufacture a login from an IPC connection.
extern "C" WEALCaptureSession *WEALLoaderOpenChannel(int socket, pid_t companion,
    NSString *bootstrapKey, WEALCaptureLoginSnapshot loginSnapshot,
    id<WEALCaptureNativeSender> sender, weal::CallsiteResult *result);
