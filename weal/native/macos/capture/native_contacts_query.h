#pragma once
#import "native_message_store.h"

// Preflight is read-only and limited to the pinned 270645 image.
bool wealPrepareNativeContactQueryAtStartup(const WEALCaptureImage &image);
bool wealNativeContactQueryAvailable(void);
// Enumerate the current login's local two native contact tables.
// Uses the client's own WCDB read handles. It neither opens account files nor
// requests keys, network contact sync, message subscriptions or UI navigation.
// complete means both local SELECTs reached EOF, not a server-wide inventory.
bool wealReadNativeContactDirectory(NSDictionary *scope, WEALNativeAccountJobCompletion completion);
