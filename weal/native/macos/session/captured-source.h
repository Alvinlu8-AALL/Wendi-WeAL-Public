#pragma once
#import "provider.h"

// Connects to an ALREADY loaded, independently authenticated capture component.
// The caller provides a dedicated inherited socket and a one-use private key.
// The peer PID/UID and the component's reported process birth time must match
// target. conversations is the user's explicit selection; wildcards are absent.
// Does not load or patch WeChat, select a client, or fabricate a login epoch.
// Used by the approved prepared-client factory. Sending capabilities come from
// the concrete peer; no capability is inferred from a successful connection.
id<WEALPersonalSource> WEALOpenCapturedPersonalSource(int socket, WEALDesktopTarget *target,
                                                   NSString *bootstrapKey, NSArray<NSString *> *conversations);
