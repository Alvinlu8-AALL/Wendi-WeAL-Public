#pragma once
#include "profile.h"

namespace weal::download {
inline constexpr capture::FunctionSpan functions270390[] = {
#include "native_download_fingerprints.inc"
};
inline constexpr capture::FunctionSpan functions270604[] = {
#include "native_download_270604_fingerprints.inc"
};
inline constexpr capture::FunctionSpan functions270645[] = {
#include "native_download_270645_fingerprints.inc"
};
struct Profile {
    capture::Build build;
    uintptr_t submit, cancel, encodeAuthentication, decodeAuthentication;
    const capture::FunctionSpan *functions;
    size_t functionCount;
    uintptr_t typeOption = 0, videoPolicy = 0;
};
// The borrowed request, completion slots and result fields were traced
// separately in the pinned images. Their common representation is in native_download_layout.h;
// these native entry points must never be selected from version text alone.
inline constexpr Profile profiles[] = {
    {capture::Build::v270390, 0x542aa54, 0x542b2b8, 0x3fd14c8, 0x3fd12e0,
     functions270390, sizeof(functions270390) / sizeof(*functions270390)},
    {capture::Build::v270604, 0x4ea7510, 0x4ea7d74, 0x3bd6f70, 0x3bd6d6c,
     functions270604, sizeof(functions270604) / sizeof(*functions270604), 0x3bde818, 0x3bdf480},
    {capture::Build::v270645, 0x517d2f0, 0x517db54, 0x3cc30b0, 0x3cc2eac,
     functions270645, sizeof(functions270645) / sizeof(*functions270645), 0x3cca898, 0x3ccb500}
};
inline const Profile *forBuild(capture::Build build) {
    for (const auto &profile : profiles) if (profile.build == build) return &profile;
    return nullptr;
}
}
