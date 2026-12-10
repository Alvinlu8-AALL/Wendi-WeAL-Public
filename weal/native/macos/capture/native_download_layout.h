#pragma once
#include "native_send_layout.h"
#include <memory>

namespace weal::download270390 {
using weal::outbound270390::Object;

// A borrowed, synchronous input to StartC2CDownload. Native copies strings and
// weakens the callback before returning. No native destructor may own this view.
// Defaults come from 2afcac0..2afcc28, independently present at 32c4c1c..32c4d84.
// 270604 has the same defaults at 235103c..235119c and 2df94fc..2df965c.
// 270645 retains the generic initializer at 2ec0544 and the common prefix
// of 24097c0. The latter's changed source-business tail is not called here.
// The namespace and legacy entry constants remain for old offline callers;
// production selects native entry points through native_download_profile.h.
// The preceding memcpy source is compiler 0xaa poisoning, NOT a default object.
struct Request {
    Object<0x460> object;
    Request() {
        object.set<int32_t>(0xa4, -1);
        object.set<uint8_t>(0xac, 1);
        for (size_t offset : {0xd8, 0x128, 0x17c, 0x318, 0x378}) object.set<uint32_t>(offset, 1);
        object.set<uint32_t>(0x170, 0x20000);
        object.set<uint32_t>(0x1a0, 30);
        object.set<float>(0x2b0, 1.0f); // Empty unordered container's load factor.
        object.set<int64_t>(0x2b8, -1);
        object.set<uint32_t>(0x398, 3);
        object.set<float>(0x3d8, 1.0f);
        object.set<uint32_t>(0x420, 8);
        object.set<uint32_t>(0x428, 5);
    }
    void string(size_t offset, const std::string &value) {
        // Exact Apple alternate-string ABI, checked before native submission.
        if (offset > object.bytes.size() - sizeof(value)) std::terminate();
        std::memcpy(object.bytes.data() + offset, &value, sizeof(value));
    }
    template<class T> void callback(const std::shared_ptr<T> &value) {
        static_assert(sizeof(value) == 16);
        std::memcpy(object.bytes.data(), &value, 16);
    }
};
constexpr uintptr_t Submit = 0x542aa54, Cancel = 0x542b2b8;
constexpr uintptr_t EncodeAuthentication = 0x3fd14c8, DecodeAuthentication = 0x3fd12e0;
constexpr size_t CompleteSlot = 0x40;
// DownloadResult: copied synchronously; never retain its native address.
constexpr size_t ResultSize = 0x3b0, ResultTaskKey = 0x38, ResultFileID = 0x78;
constexpr size_t ResultFileType = 0x30;
} // namespace weal::download270390
