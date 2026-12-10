#import "native_sent_text.h"
#import "image_profile.h"
#import "network_capture.h"
#include <CommonCrypto/CommonDigest.h>
#include <array>
#include <cstring>
#include <mutex>

namespace {
std::mutex sentConfiguration;
WEALNativeSentText sentObserver;
#if defined(__arm64__)
// The two observed callers pass x0..x3 and consume no result. Unlike the outer
// TextSender completion, this update function has no hidden x8 result object.
using NativeUpdate = void (*)(void *, const void *, uintptr_t, uintptr_t);
NativeUpdate originalUpdate = nullptr;
WEALCaptureImage sentImage;
bool sentInstalled = false, sentHealthy = false;
constexpr weal::capture::FunctionSpan sentFunctions[] = {
#include "native_sent_text_270645_fingerprints.inc"
};

bool sentFingerprint(uintptr_t base) {
    std::array<uint8_t, 5760> bytes{};
    constexpr char hex[] = "0123456789abcdef";
    for (const auto &span : sentFunctions) {
        if (span.bytes > bytes.size() || !wealReadOwnCaptureBytes(nullptr, base + span.rva, bytes.data(), span.bytes)) return false;
        uint8_t digest[CC_SHA256_DIGEST_LENGTH];
        CC_SHA256(bytes.data(), static_cast<CC_LONG>(span.bytes), digest);
        for (size_t i = 0; i < sizeof(digest); ++i)
            if (hex[digest[i] >> 4] != span.sha256[i * 2] || hex[digest[i] & 15] != span.sha256[i * 2 + 1]) return false;
    }
    return true;
}

template<class T> bool readSent(uintptr_t address, T &value) {
    return wealReadOwnCaptureBytes(nullptr, address, &value, sizeof(value)) == 1;
}

void sentTextUpdated(void *sender, const void *sharedMessage, uintptr_t updateFlags, uintptr_t notifyFlags) {
    // Preserve the native coroutine, original arguments and exception behavior.
    // The native caller releases its stack-held shared owner after we return.
    originalUpdate(sender, sharedMessage, updateFlags, notifyFlags);
    @autoreleasepool {
        WEALNativeSentText observer;
        uintptr_t base;
        {
            std::lock_guard<std::mutex> lock(sentConfiguration);
            observer = sentObserver; base = sentImage.base;
        }
        if (!observer) return;
        uintptr_t message = 0;
        auto shared = reinterpret_cast<uintptr_t>(sharedMessage);
        // Extract only the caller-owned pointer. The session checks its active
        // subscription before the decoder reads type/state/server or any route.
        if (!readSent(shared, message) || !message) return;
        @try { try {
            observer(base, reinterpret_cast<void *>(message), wealReadOwnCaptureBytes);
        } catch (...) { /* Observation cannot alter the completed native call. */ } }
        @catch (NSException *) { /* Preserve native caller cleanup after an observer error. */ }
    }
}
#endif
}

weal::CallsiteResult wealArmNativeSentTextAtStartup(const WEALCaptureImage &image) {
#if defined(__arm64__)
    std::lock_guard<std::mutex> lock(sentConfiguration);
    if (sentInstalled) return weal::CallsiteResult::occupied;
    if (!image.base || !image.profile || image.profile->build != weal::capture::Build::v270645 ||
        !sentFingerprint(image.base)) return weal::CallsiteResult::unsupported;
    sentImage = image;
    originalUpdate = reinterpret_cast<NativeUpdate>(image.base + 0x28e09a0);
    sentObserver = nil;
    for (uintptr_t call : {uintptr_t(0x294323c), uintptr_t(0x2943994)}) {
        auto result = weal::replaceCall(image.base + call, image.base + 0x28e09a0,
            reinterpret_cast<uintptr_t>(&sentTextUpdated));
        if (result == weal::CallsiteResult::installed || result == weal::CallsiteResult::protectionRestore)
            sentInstalled = true;
        // A partial install remains original-only forwarding. Do not retry it
        // after startup. protectionRestore remains fatal to the startup caller.
        if (result != weal::CallsiteResult::installed) return result;
    }
    sentHealthy = true;
    return weal::CallsiteResult::installed;
#else
    (void)image;
    return weal::CallsiteResult::unsupported;
#endif
}

bool wealNativeSentTextAvailable(void) {
#if defined(__arm64__)
    std::lock_guard<std::mutex> lock(sentConfiguration);
    return sentHealthy;
#else
    return false;
#endif
}

bool wealSetNativeSentTextObserver(WEALNativeSentText observer) {
#if defined(__arm64__)
    if (!observer) return false;
    std::lock_guard<std::mutex> lock(sentConfiguration);
    if (!sentHealthy) return false;
    sentObserver = [observer copy];
    return true;
#else
    (void)observer;
    return false;
#endif
}

void wealStopNativeSentTextObserver(void) {
    std::lock_guard<std::mutex> lock(sentConfiguration);
    sentObserver = nil;
}
