#import "native_emoticon_cache.h"
#import "native_message_store.h"
#import "native_emoticon.h"
#import "network_capture.h"
#include <CommonCrypto/CommonDigest.h>
#include <atomic>
#include <array>
#include <cstring>
#include <string>
#include <vector>

namespace {
struct NativeString { alignas(8) unsigned char bytes[24]{}; ~NativeString() {} };
struct Shared { uintptr_t object = 0, owner = 0; ~Shared() {} };
struct Runtime {
    uintptr_t base = 0;
    NativeString (*material)() = nullptr;
    void (*destroyString)(NativeString *) = nullptr;
    Shared (*resource)(const std::string *, const NativeString *, uint32_t) = nullptr;
    uintptr_t (*data)(uintptr_t) = nullptr;
    size_t (*size)(uintptr_t) = nullptr;
    void (*releaseWeak)(uintptr_t) = nullptr;
};
Runtime runtime;
std::atomic<bool> prepared{false};
struct MaterialOwner {
    NativeString *value;
    void (*destroy)(NativeString *);
    ~MaterialOwner() { destroy(value); }
};
struct SharedOwner {
    Shared pair;
    void (*releaseWeak)(uintptr_t);
    ~SharedOwner() {
        if (!pair.owner) return;
        auto *count = reinterpret_cast<int64_t *>(pair.owner + 8);
        if (__atomic_fetch_sub(count, 1, __ATOMIC_ACQ_REL) == 0) {
            auto table = *reinterpret_cast<uintptr_t **>(pair.owner);
            reinterpret_cast<void (*)(uintptr_t)>(table[2])(pair.owner);
            releaseWeak(pair.owner);
        }
    }
};
bool digest(NSString *value) {
    return [value isKindOfClass:NSString.class] && value.length == 32 &&
        [value rangeOfString:@"^[a-f0-9]{32}$" options:NSRegularExpressionSearch].location != NSNotFound;
}
#if defined(__arm64__)
constexpr weal::capture::FunctionSpan spans[] = {
#include "native_emoticon_cache_270645_fingerprints.inc"
};
bool fingerprint(uintptr_t base) {
    std::vector<unsigned char> bytes;
    constexpr char hex[] = "0123456789abcdef";
    for (const auto &span : spans) {
        bytes.resize(span.bytes);
        if (!wealReadOwnCaptureBytes(nullptr, base + span.rva, bytes.data(), bytes.size())) return false;
        unsigned char hash[32]; CC_SHA256(bytes.data(), static_cast<CC_LONG>(bytes.size()), hash);
        for (size_t i = 0; i < 32; i++)
            if (hex[hash[i] >> 4] != span.sha256[2 * i] || hex[hash[i] & 15] != span.sha256[2 * i + 1]) return false;
    }
    return true;
}
#endif
}

bool wealPrepareNativeEmoticonCacheAtStartup(const WEALCaptureImage &image) {
#if defined(__arm64__)
    if (!image.base || image.profile != &weal::capture::profiles[2]) return false;
    if (prepared.load()) return runtime.base == image.base;
    if (!fingerprint(image.base)) return false;
    runtime.base = image.base;
    runtime.material = reinterpret_cast<decltype(runtime.material)>(image.base + 0x3deac40);
    runtime.destroyString = reinterpret_cast<decltype(runtime.destroyString)>(image.base + 0x18170);
    runtime.resource = reinterpret_cast<decltype(runtime.resource)>(image.base + 0x3f97f30);
    runtime.data = reinterpret_cast<decltype(runtime.data)>(image.base + 0x41dec40);
    runtime.size = reinterpret_cast<decltype(runtime.size)>(image.base + 0x41dec58);
    runtime.releaseWeak = reinterpret_cast<decltype(runtime.releaseWeak)>(image.base + 0x67ff688);
    prepared.store(true); return true;
#else
    (void)image; return false;
#endif
}
bool wealNativeEmoticonCacheAvailable(void) { return prepared.load() && wealNativeMessageStoreAvailable(); }
bool wealCachedEmoticonOriginalValid(const WEALNativeAttachment &original) {
    return original.origin == WEALNativeAttachmentOrigin::CachedEmoticon270645 &&
        ((original.nativeType == 47 && !original.convertedEmoticon) || (original.nativeType == 49 && original.convertedEmoticon)) &&
        wealNativeEmoticonCacheAvailable() && original.imageBase == runtime.base &&
        digest(original.publicMD5) && !original.publicURL && !original.fileName &&
        original.fileID.empty() && original.aesKey.empty() && !original.expectedBytes && !original.inlineAudio;
}
bool wealReadNativeEmoticonCache(const WEALNativeAttachment &original, NSUInteger limit,
    BOOL (^authorize)(void), void (^completion)(NSDictionary *resource)) {
    if (!NSThread.isMainThread || !authorize || !completion || !authorize() || !limit || limit > 2 * 1024 * 1024 ||
        !wealCachedEmoticonOriginalValid(original)) return false;
    const Runtime api = runtime;
    NSString *md5 = [original.publicMD5 copy];
    BOOL converted = original.convertedEmoticon;
    return wealScheduleNativeAccountJob(original.scope, ^id(WEALNativeAccountContext *context) {
        if (!authorize() || context.imageBase != api.base || ![context isCurrent]) return nil;
        // The client's resource material is passed straight to its own reader.
        // Neither this value nor native file paths are copied into a result.
        NativeString material = api.material();
        MaterialOwner materialOwner{&material, api.destroyString};
        uint64_t size = material.bytes[23];
        if (size & 128) std::memcpy(&size, material.bytes + 8, sizeof(size));
        if ((size != 16 && size != 32) || !authorize() || ![context isCurrent]) return nil;
        std::string identifier(md5.UTF8String);
        SharedOwner resource{api.resource(&identifier, &material, 1), api.releaseWeak};
        if (!resource.pair.object || !resource.pair.owner || !authorize() || ![context isCurrent]) return nil;
        size_t count = api.size(resource.pair.object);
        uintptr_t pointer = api.data(resource.pair.object);
        if (!pointer || !count || count > 1024 * 1024 + 16) return nil;
        NSMutableData *bytes = [NSMutableData dataWithLength:count];
        if (!wealReadOwnCaptureBytes(nullptr, pointer, bytes.mutableBytes, count) || ![context isCurrent]) return nil;
        // The native decoder can retain block padding. Accept only the exact
        // original digest, with one canonical PKCS#7 suffix removed if needed.
        return wealValidateEmoticonBytes(bytes, md5, limit, YES, ^BOOL { return authorize() && [context isCurrent]; }, converted);
    }, ^(id result, NSString *) {
        completion(authorize() && [result isKindOfClass:NSDictionary.class] ? result : nil);
    });
}
