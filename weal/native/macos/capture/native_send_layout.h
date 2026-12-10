#pragma once
#include <array>
#include <cstddef>
#include <cstdint>
#include <cstring>
#include <string>

namespace weal::outbound270390 {
// The namespace is retained for existing fixture/download clients. The three
// pinned versions share these protobuf field offsets, but not their vtables.
struct Tables {
    uintptr_t recipient, textItem, textRequest, textResponse, textResult;
    uintptr_t baseRequest, baseResponse, quoteItem, quoteRequest, quoteResponse;
    uintptr_t textTask, quoteTask;
};
inline constexpr Tables tables270390 = {
    0x97b31c8,0x977e8f0,0x977e968,0x977ea58,0x977e9e0,
    0x977e758,0x977e7e8,0x97ca160,0x97ca1d8,0x97ca250,0x96e04f0,0x96de768};
inline constexpr Tables tables270604 = {
    0x8646368,0x85fdca8,0x85fdd20,0x85fde10,0x85fdd98,
    0x85fdb10,0x85fdba0,0x865d300,0x865d378,0x865d3f0,0x854a7f0,0x8549540};
inline constexpr Tables tables270645 = {
    0x89936d0,0x894a7e0,0x894a858,0x894a948,0x894a8d0,
    0x894a648,0x894a6d8,0x89aa938,0x89aa9b0,0x89aaa28,0x8895dd0,0x8894b20};
// Independently matched through constructor/serializer/response vtable slots.
// These table RVAs stayed fixed in 270688 while their methods moved.
inline constexpr Tables tables270688 = {
    0x89936d0,0x894a7e0,0x894a858,0x894a948,0x894a8d0,
    0x894a648,0x894a6d8,0x89aa938,0x89aa9b0,0x89aaa28,0x8895dd0,0x8894b20};
// Independently reconstructed from the exact image's constructors, protobuf
// serializers, copy functions and native callers. These are borrowed prototypes;
// the native task factory deep-copies them synchronously. Never let a native
// destructor own our stack objects or strings.
template<size_t Size> struct alignas(8) Object {
    std::array<uint8_t, Size> bytes{};
    template<class T> void set(size_t offset, T value) {
        static_assert(sizeof(T) <= Size);
        if (offset > Size - sizeof(T)) std::terminate();
        std::memcpy(bytes.data() + offset, &value, sizeof(value));
    }
    void pointer(size_t offset, const void *value) { set(offset, reinterpret_cast<uintptr_t>(value)); }
    void table(uintptr_t base, uintptr_t rva) { set(0, base + rva); }
};
struct Descriptor {
    uint32_t values[6];
    std::string url;
    uint8_t enabled = 1;
    uint8_t padding[7]{};
    explicit Descriptor(bool quote) : values{quote ? 222U : 522U, 0, 0, 1, quote ? 222U : 522U, 0},
        url(quote ? "/cgi-bin/micromsg-bin/sendappmsg" : "/cgi-bin/micromsg-bin/newsendmsg") {}
};
struct Parameters { uint32_t prefix[2]{}; std::string urlOverride; uint32_t specified = 0, timeout = 0; };
// 270645 copies eight bytes at +36, rather than the older four. Keep the
// original 40-byte prefix and provide the new routing word at +40. Zero is
// the native task constructor's default; no alternative route is forced.
// Older submission functions consume only the common prefix of this storage.
struct Parameters270645 { Parameters common; uint32_t routing = 0; uint32_t padding = 0; };
static_assert(sizeof(void *) == 8 && sizeof(std::string) == 24);
static_assert(sizeof(Descriptor) == 56 && offsetof(Descriptor, url) == 24);
static_assert(sizeof(Parameters) == 40 && offsetof(Parameters, specified) == 32);
static_assert(sizeof(Parameters270645) == 48 && offsetof(Parameters270645, common) == 0 &&
              offsetof(Parameters270645, routing) == 40);

// Confirm the Apple alternate string ABI before passing even a borrowed string
// to this image. A different libc++ ABI must remain unsupported.
inline bool stringABI() {
    std::string shortValue = "weal", longValue(64, 'w');
    uint8_t bytes[24];
    std::memcpy(bytes, &shortValue, 24);
    if (bytes[23] != 4 || std::memcmp(bytes, "weal\0", 5)) return false;
    std::memcpy(bytes, &longValue, 24);
    const char *data; uint64_t size;
    std::memcpy(&data, bytes, 8); std::memcpy(&size, bytes + 8, 8);
    return (bytes[23] & 128) && size == 64 && data == longValue.data();
}

struct TextRequest {
    Object<0x30> request;
    Object<0x38> item;
    Object<0x18> recipient;
    void *element = nullptr;
    TextRequest(uintptr_t base, const std::string &chat, const std::string &text, uint32_t created, uint32_t client,
                const Tables &tables = tables270390) {
        recipient.table(base, tables.recipient);
        recipient.pointer(8, &chat); recipient.set<uint32_t>(0x14, 1);
        item.table(base, tables.textItem);
        item.pointer(8, &recipient); item.pointer(0x10, &text);
        item.set<uint32_t>(0x18, 1); item.set(0x1c, created); item.set(0x28, client);
        item.set<uint32_t>(0x34, 0x1f);
        element = &item;
        request.table(base, tables.textRequest); request.pointer(8, &element);
        request.set<uint32_t>(0x10, 1); request.set<uint32_t>(0x14, 1); request.set<uint32_t>(0x18, 1);
        request.set<uint32_t>(0x20, 1); request.set<uint32_t>(0x28, 1);
    }
};
struct QuoteRequest {
    Object<0x68> request;
    Object<0x78> item;
    Object<0x38> baseRequest;
    std::string empty;
    QuoteRequest(uintptr_t base, const std::string &self, const std::string &chat,
                 const std::string &xml, const std::string &client, uint32_t created,
                 const Tables &tables = tables270390) {
        baseRequest.table(base, tables.baseRequest);
        baseRequest.set<uint32_t>(0x34, 0x20); // Native caller sets BaseRequest.Scene = 0.
        item.table(base, tables.quoteItem);
        item.pointer(8, &self); item.pointer(0x10, &empty); item.pointer(0x18, &chat);
        item.set<uint32_t>(0x20, 57); item.set<uint32_t>(0x24, 0);
        item.pointer(0x28, &xml); item.pointer(0x30, &client); item.set(0x38, created);
        item.set<uint32_t>(0x70, 0xff);
        request.table(base, tables.quoteRequest); request.pointer(8, &baseRequest); request.pointer(0x10, &item);
        request.set<uint32_t>(0x48, 2); // Native caller's ordinary (non-resend) branch.
        request.set<uint32_t>(0x64, 0x403);
    }
};
} // namespace weal::outbound270390
