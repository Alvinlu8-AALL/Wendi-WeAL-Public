#pragma once
#import "entry.h"

enum class WEALLoaderConnectResult : uint32_t { connected, unavailable, invalidInvitation, transportFailed, wrongPeer };
// Call on main, after the version binding observes native initialization.
// invitation must be delivered privately by the approved launcher; this method
// must not consume a dictionary from an untrusted file/URL/other application's IPC.
// Establishes the actual socket off main, then opens the capture session on main.
// completion always runs on main for accepted work and must retain the returned
// session for its intended lifetime. No new login generation is made here.
extern "C" BOOL WEALLoaderConnectInvitation(NSDictionary *invitation,
    WEALCaptureLoginSnapshot snapshot, id<WEALCaptureNativeSender> sender,
    void (^completion)(WEALCaptureSession *session, WEALLoaderConnectResult result));
