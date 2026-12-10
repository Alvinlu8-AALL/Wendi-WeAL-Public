#pragma once
#import "send_gate.h"
#include "image_profile.h"
#include "callsite.h"

// Exact versioned arm64 binding. Install before the image's initializers, after
// wealResolveCaptureImage succeeds. Never adopt a pre-existing account object.
weal::CallsiteResult wealArmLoginLifecycleAtStartup(const WEALCaptureImage &image);
bool wealLoginLifecycleArmed(void);
// Reads the ID only on an authenticated caller's request. The generation comes
// from native context installation, survives IPC reconnects, and is invalidated
// before native account teardown/replacement. No UI or external process reads.
NSDictionary *wealNativeLoginSnapshot(void);
// Called outside the lifecycle lock after invalidation; may run on a native
// worker thread. Register/replace on main. Does not replay or read an account.
void wealSetLoginEndedObserver(void (^observer)(NSDictionary *scope));

// Synchronous, main-thread native submission only. Keeps pre-teardown hooks
// from advancing while the operation uses this login. No waits or run-loop
// pumping in operation; false after a reentrant login change means unknown.
bool wealWithNativeLogin(NSDictionary *scope, void (^operation)(uintptr_t base, uintptr_t root));

// For an already-issued native callback that must synchronously authenticate
// on its native worker thread. Never waits for the lifecycle lock or dispatches
// to main. Busy/stale login fails; operation must be bounded and must not invoke
// user code, create tasks, or pump a run loop. It does not establish a new scope.
bool wealWithNativeCallbackLogin(NSDictionary *scope, void (^operation)(uintptr_t base));
