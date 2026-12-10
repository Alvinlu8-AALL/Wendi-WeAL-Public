#pragma once
#import "send_gate.h"
#include "image_profile.h"

// Read-only code preflight, before image initializers. No account access, task
// creation, patches or sending. Exact 270390 arm64 only.
bool wealPrepareNativeSenderAtStartup(const WEALCaptureImage &image);
// Construct on main after startup. Actual requests still require the capture
// session's authenticated, separately granted per-chat send permission.
id<WEALCaptureNativeSender> wealNativeSender(void);
