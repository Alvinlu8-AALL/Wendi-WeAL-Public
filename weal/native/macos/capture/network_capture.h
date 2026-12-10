#pragma once
#import <Foundation/Foundation.h>
#include "../receive/decoder.h"
#include "callsite.h"
struct WEALCaptureImage;
namespace weal::receive { struct Layout; }

// The callback runs on the message-construction thread before WeChat's finalizer.
// Keep work bounded and copy any needed bytes before returning. The source must
// obtain the account/login independently and subscribe only after user approval.
typedef void (^WEALNetworkMessage)(uintptr_t imageBase, void *message, int mode, weal_read_bytes reader);

// Checks the loaded image without observing messages or changing instructions.
bool wealPrepareNetworkCapture(void);

// Returns the pinned decoder layout of this installed callback's image. Never
// infers the version from message memory or trusts an IPC-supplied version.
const weal::receive::Layout *wealNetworkReceiveLayout(uintptr_t imageBase);
// The exact installed image has the reviewed inline type-34 byte field.
// Optional in self-owned fixtures which omit network capture entirely.
uintptr_t wealNetworkInlineVoiceBase(void) __attribute__((weak_import));
// Typed own-origin storage projections are verified for network mode 1 on 270645.
bool wealNetworkOwnSentMessagesAvailable(void);

// Main-thread lookup through this build's AppContext account accessor. The
// result is an account ID, not a login-session identifier or capture permission.
NSString *wealReadNativeCaptureAccount(void);

// Explicit installation in a quiescent startup phase before networking only.
// Locates an already-loaded, explicitly supported arm64
// image, checks its disk hash and live code, then redirects its network call.
// It never opens another process or loads WeChat. No constructor installs it.
weal::CallsiteResult wealInstallNetworkCapture(WEALNetworkMessage callback);

// Startup-loader path. selected must come from the exact-image resolver in the
// current add-image callback, before that image's initializers. Arms forwarding
// WITHOUT an observer: no message/account bytes are requested. The loader must
// pin both itself and this component before calling, and abort on protectionRestore.
weal::CallsiteResult wealArmNetworkCaptureAtStartup(const WEALCaptureImage &selected);

// Rebinds an installed, healthy receiver after a separately authorised new
// subscription. It changes only the observer and never patches the call twice.
bool wealSetNetworkCaptureObserver(WEALNetworkMessage callback);

// Stops observation. The in-process forwarding code must remain loaded until
// process exit. A callback that has already begun is allowed to finish.
void wealStopNetworkCapture(void);

// Reader for the decoder's supplied address space, always mach_task_self().
int wealReadOwnCaptureBytes(void *context, uint64_t address, void *output, size_t size);
