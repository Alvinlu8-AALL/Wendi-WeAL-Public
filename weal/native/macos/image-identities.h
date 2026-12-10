#pragma once

// Component build metadata, not a functional or runtime attestation. Keep the
// exact image pairs aligned with receive/layout.h and app/mac/native-profiles.json.
// The preparer reads this Mach-O section WITHOUT loading any of the libraries.
#define WEAL_IMAGE_IDENTITIES_JSON \
    "{\"schema\":1,\"architecture\":\"arm64\",\"images\":[" \
    "{\"build\":\"270390\",\"uuid\":\"DCB33DF7-9EBD-390F-A9BE-0AD0EB3CDD80\"," \
    "\"sha256\":\"9beeba8587f6b342a459e7e583d662859da2a701268787967f849f17dfc00596\"}," \
    "{\"build\":\"270604\",\"uuid\":\"4C4C4478-5555-3144-A131-30F3F94D8ECC\"," \
    "\"sha256\":\"f99eae67e97bf49c49e9af799971fdd751138ed0db2c0df25376b3126735b057\"}," \
    "{\"build\":\"270645\",\"uuid\":\"4C4C4463-5555-3144-A1F1-1D597DB7759C\"," \
    "\"sha256\":\"cbec1b3945083f8676dd0bbb8b7da6276c56d916714bba85db62fa96dd7618f4\"}," \
    "{\"build\":\"270688\",\"uuid\":\"4C4C4468-5555-3144-A1D3-8FC61562259E\"," \
    "\"sha256\":\"4093bbaef71ac8ca13842e4477ef947e08c6525a0406ba961cbbba747d06992e\"}]}"

#if defined(__arm64__)
#define WEAL_EMIT_IMAGE_IDENTITIES() \
    __attribute__((used, section("__TEXT,__weal_images"))) \
    static const char weal_image_identities[] = WEAL_IMAGE_IDENTITIES_JSON
#else
#define WEAL_EMIT_IMAGE_IDENTITIES() \
    __attribute__((used, section("__TEXT,__weal_images"))) \
    static const char weal_image_identities[] = "{\"schema\":1,\"images\":[]}"
#endif
