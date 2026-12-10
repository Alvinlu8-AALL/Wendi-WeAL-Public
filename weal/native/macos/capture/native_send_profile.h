#pragma once
#include "profile.h"
#include "native_send_layout.h"

namespace weal::outbound {
inline constexpr capture::FunctionSpan functions270390[] = {
#include "native_send_fingerprints.inc"
};
inline constexpr capture::FunctionSpan functions270604[] = {
#include "native_send_270604_fingerprints.inc"
};
inline constexpr capture::FunctionSpan functions270645[] = {
#include "native_send_270645_fingerprints.inc"
};
inline constexpr capture::FunctionSpan functions270688[] = {
#include "native_send_270688_fingerprints.inc"
};
struct Profile {
    capture::Build build;
    outbound270390::Tables tables;
    uintptr_t rootTable, serviceTable, serviceStart, submit, textFactory, quoteFactory;
    const capture::FunctionSpan *functions;
    size_t functionCount;
    size_t textResponseOffset = 0xa8, quoteResponseOffset = 0xe0;
};
inline constexpr Profile profiles[] = {
    {capture::Build::v270390, outbound270390::tables270390,
     0x977ef70,0x977d6d0,0x400d458,0x3ff5fac,0x2d2da80,0x2cdeac4,
     functions270390, sizeof(functions270390) / sizeof(*functions270390)},
    {capture::Build::v270604, outbound270390::tables270604,
     0x85ff708,0x85ff0a0,0x3c28680,0x3bfa884,0x2884380,0x285ac98,
     functions270604, sizeof(functions270604) / sizeof(*functions270604)},
    {capture::Build::v270645, outbound270390::tables270645,
     0x894c7e8,0x894c180,0x3d210a0,0x3ce6904,0x2946a80,0x291d358,
     functions270645, sizeof(functions270645) / sizeof(*functions270645), 0xb0, 0xe8},
    {capture::Build::v270688, outbound270390::tables270688,
     0x894c7e8,0x894c180,0x3d20ce0,0x3ce6544,0x2946f40,0x291d818,
     functions270688, sizeof(functions270688) / sizeof(*functions270688), 0xb0, 0xe8}
};
inline const Profile *forBuild(capture::Build build) {
    for (const auto &profile : profiles) if (profile.build == build) return &profile;
    return nullptr;
}
}
