#pragma once
#import <Foundation/Foundation.h>
#include "callsite.h"
#include "../receive/decoder.h"
struct WEALCaptureImage;

// Runs synchronously after the client's TextSender updates a local Message.
// The caller still holds its shared<Message> until this callback
// returns. Copy projections now; never retain the supplied pointer. The decoder
// must first verify subscription scope, then enforce type 1, state 2, nonzero
// server ID, the current account and an authorized chat before reading text.
typedef void (^WEALNativeSentText)(uintptr_t imageBase, void *message, weal_read_bytes reader);

// Exact 270645 arm64 startup only, before image initializers. Verifies both
// complete native functions and redirects two callsites to original-first
// forwarding. No observer or message/account lookup is installed implicitly.
weal::CallsiteResult wealArmNativeSentTextAtStartup(const WEALCaptureImage &image);
bool wealNativeSentTextAvailable(void);
bool wealSetNativeSentTextObserver(WEALNativeSentText observer);
void wealStopNativeSentTextObserver(void);
