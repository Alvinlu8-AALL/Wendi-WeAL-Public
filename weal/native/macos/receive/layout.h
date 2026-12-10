#pragma once
#include <cstddef>
#include <cstdint>
#include <cstring>

namespace weal::receive {
// Independent layouts, selected by the complete arm64 slice fingerprint.
// A decode layout never grants permission to load, capture, or send messages.
struct Layout {
    const char *build;
    const char *sliceHash;
    uint64_t vtable;
    size_t type, from, to, serverId, created, content, source;
    const char *metadata;
};

inline constexpr Layout layouts[] = {
    {"270390", "9beeba8587f6b342a459e7e583d662859da2a701268787967f849f17dfc00596",
     0x9799028, 0x0c, 0x18, 0x30, 0xf8, 0x114, 0x130, 0x160,
     "{\"abi_version\":1,\"architecture\":\"arm64\",\"cpu_subtype\":0,\"build\":\"270390\","
     "\"slice_sha256\":\"9beeba8587f6b342a459e7e583d662859da2a701268787967f849f17dfc00596\","
     "\"receive_implemented\":\"text_decoder\",\"text_quote_decoder\":true,\"link_card_decoder\":true,\"file_card_decoder\":true,"
     "\"live_receive_verified\":false,\"send_implemented\":false}"},
    // 270604: network constructor 40e4c9c, type writer 40e5a90,
    // finalizer 40e5efc. Body/source/ID/time moved; from/to did not.
    {"270604", "f99eae67e97bf49c49e9af799971fdd751138ed0db2c0df25376b3126735b057",
     0x8624160, 0x0c, 0x18, 0x30, 0xe0, 0xfc, 0x118, 0x148,
     "{\"abi_version\":1,\"architecture\":\"arm64\",\"cpu_subtype\":0,\"build\":\"270604\","
     "\"slice_sha256\":\"f99eae67e97bf49c49e9af799971fdd751138ed0db2c0df25376b3126735b057\","
     "\"receive_implemented\":\"text_decoder\",\"text_quote_decoder\":true,\"link_card_decoder\":true,\"file_card_decoder\":true,"
     "\"live_receive_verified\":false,\"send_implemented\":false}"},
    // 270645 arm64, UUID 4C4C4463-5555-3144-A1F1-1D597DB7759C.
    // Offline constructor 41f475c writes vtable 89712a8 at 41f4794..41f479c.
    // From/to remain +18/+30 (41f47ac, 41f49e0); ID/time writes are
    // 41f486c/41f48f0. Body/source copies use +118/+148 at 41f48d0/41f48e8.
    // Type writer 41f5590 uses +0c; finalizer 41f59bc reads source at 41f5a18.
    // Capture, prepared-client identity and media-original eligibility each
    // have their own profile; this table alone declares only decode layout.
    {"270645", "cbec1b3945083f8676dd0bbb8b7da6276c56d916714bba85db62fa96dd7618f4",
     0x89712a8, 0x0c, 0x18, 0x30, 0xe0, 0xfc, 0x118, 0x148,
     "{\"abi_version\":1,\"architecture\":\"arm64\",\"cpu_subtype\":0,\"build\":\"270645\","
     "\"slice_sha256\":\"cbec1b3945083f8676dd0bbb8b7da6276c56d916714bba85db62fa96dd7618f4\","
     "\"receive_implemented\":\"text_decoder\",\"text_quote_decoder\":true,\"link_card_decoder\":true,\"file_card_decoder\":true,"
     "\"live_receive_verified\":false,\"send_implemented\":false}"},
    // 270688 arm64, UUID 4C4C4468-5555-3144-A1D3-8FC61562259E.
    // The constructor independently confirms the vtable at 41f4454..41f445c,
    // from/to at 41f446c/41f46a0, ID/time at 41f452c/41f45b0, and
    // body/source at 41f4590/41f45a8. The type writer at 41f5250 and
    // source reader at 41f56d8 confirm the other reads of this text layout.
    {"270688", "4093bbaef71ac8ca13842e4477ef947e08c6525a0406ba961cbbba747d06992e",
     0x89712a8, 0x0c, 0x18, 0x30, 0xe0, 0xfc, 0x118, 0x148,
     "{\"abi_version\":1,\"architecture\":\"arm64\",\"cpu_subtype\":0,\"build\":\"270688\","
     "\"slice_sha256\":\"4093bbaef71ac8ca13842e4477ef947e08c6525a0406ba961cbbba747d06992e\","
     "\"receive_implemented\":\"text_decoder\",\"text_quote_decoder\":true,\"link_card_decoder\":true,\"file_card_decoder\":true,"
     "\"live_receive_verified\":false,\"send_implemented\":false}"}
};

inline const Layout *findLayout(const char *architecture, uint32_t subtype,
                                const char *build, const char *hash) {
    if (!architecture || !build || !hash || subtype || std::strcmp(architecture, "arm64")) return nullptr;
    for (const auto &layout : layouts)
        if (!std::strcmp(build, layout.build) && !std::strcmp(hash, layout.sliceHash)) return &layout;
    return nullptr;
}
}
