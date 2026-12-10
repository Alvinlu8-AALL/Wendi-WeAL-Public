#pragma once
#import <Foundation/Foundation.h>
#include "image_profile.h"

// Exact-image code preflight only. Does not inspect an account or its cache.
bool wealPrepareNativeContactsAtStartup(const WEALCaptureImage &image);
// Explicit directory request, before subscription, on main. Returns IDs from
// the client's ALREADY LOADED contact cache, never a claim of a full directory.
// Exact 270604 also reads its LRU and optional nickname/remark/alias strings.
// Labels are bounded and never routing identifiers; missing != known empty.
// Does not construct a service, consume its pending-update list, or read chats.
NSDictionary *wealNativeContacts(NSDictionary *scope) __attribute__((weak_import));
