#pragma once
#import "../capture/bootstrap.h"

// The concrete version adapter registers once after native initialization.
// The snapshot must observe the real login lifecycle; no nickname, IPC epoch,
// or synthetic identity is accepted as an implementation of this contract.
// Startup control registers the selected pinned lifecycle when armed. Its
// sender is present only after native code preflight. A nil snapshot is rejected.
extern "C" BOOL WEALLoaderRegisterNativeBinding(WEALCaptureLoginSnapshot snapshot,
                                                id<WEALCaptureNativeSender> sender);

// Loader-internal startup: adopts only the descriptor explicitly inherited from
// the approved parent. Defers all parsing/connecting until the main run loop.
void wealScheduleInheritedControl(void);
