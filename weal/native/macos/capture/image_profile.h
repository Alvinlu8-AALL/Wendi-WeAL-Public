#pragma once
#include <cstdint>
#include "profile.h"
struct mach_header;

struct WEALCaptureImage {
    uintptr_t base = 0;
    uintptr_t networkCall = 0;
    uintptr_t finalizer = 0;
    uintptr_t contextGetter = 0;
    uintptr_t contextVtable = 0;
    uintptr_t accountAccessor = 0;
    const weal::capture::Profile *profile = nullptr;
};

// Resolves only an already-loaded image whose full arm64 disk slice matches
// the supported build. The test executable links its own factory instead.
bool wealFindCaptureImage(WEALCaptureImage &image);

// dyld's add-image notification supplies the exact new mapping. Resolve that
// mapping directly: it need not already be visible in dyld's image enumeration.
// This does not read an account, install a hook, or call image initializers.
bool wealResolveCaptureImage(const mach_header *header, const char *path, WEALCaptureImage &image);
