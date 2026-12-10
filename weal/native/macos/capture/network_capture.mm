#import "network_capture.h"
#import "image_profile.h"
#include "../identifiers.h"
#include <mach/mach.h>
#include <mach/mach_vm.h>
#include <array>
#include <cstring>
#include <mutex>

namespace {
std::mutex configuration;
WEALNetworkMessage observer;
#if defined(__arm64__)
using Finalizer = void (*)(void *, int);
Finalizer original = nullptr;
WEALCaptureImage image;
bool installed = false;
bool healthy = false;
#endif
}

int wealReadOwnCaptureBytes(void *, uint64_t address, void *output, size_t size) {
    if (!address || !output || !size || size > 65537 || address > UINT64_MAX - size) return 0;
    mach_vm_size_t copied = 0;
    return mach_vm_read_overwrite(mach_task_self(), address, size,
        reinterpret_cast<mach_vm_address_t>(output), &copied) == KERN_SUCCESS && copied == size;
}

namespace {
#if defined(__arm64__)
void messageArrived(void *message, int mode) {
    @autoreleasepool {
        WEALNetworkMessage callback;
        {
            std::lock_guard<std::mutex> lock(configuration);
            callback = observer;
        }
        if (callback && mode == 1) {
            @try {
                try { callback(image.base, message, mode, wealReadOwnCaptureBytes); }
                catch (...) { /* Observation must not consume the client's original call. */ }
            } @catch (NSException *) { /* Preserve the original operation after an observer exception. */ }
        }
    }
    original(message, mode);
}

#endif
}

bool wealPrepareNetworkCapture(void) {
#if defined(__arm64__)
    std::lock_guard<std::mutex> lock(configuration);
    return image.base || wealFindCaptureImage(image);
#else
    return false;
#endif
}

const weal::receive::Layout *wealNetworkReceiveLayout(uintptr_t imageBase) {
#if defined(__arm64__)
    std::lock_guard<std::mutex> lock(configuration);
    return healthy && image.base == imageBase && image.profile ? image.profile->receive : nullptr;
#else
    (void)imageBase; return nullptr;
#endif
}

uintptr_t wealNetworkInlineVoiceBase(void) {
#if defined(__arm64__)
    std::lock_guard<std::mutex> lock(configuration);
    if (!healthy || !image.profile) return 0;
    auto build = image.profile->build;
    return build == weal::capture::Build::v270604 || build == weal::capture::Build::v270645 ||
        build == weal::capture::Build::v270688 ? image.base : 0;
#else
    return 0;
#endif
}

bool wealNetworkOwnSentMessagesAvailable(void) {
#if defined(__arm64__)
    std::lock_guard<std::mutex> lock(configuration);
    return healthy && image.profile && image.profile->build == weal::capture::Build::v270645;
#else
    return false;
#endif
}

NSString *wealReadNativeCaptureAccount(void) {
#if defined(__arm64__)
    if (![NSThread isMainThread]) return nil;
    WEALCaptureImage selected;
    {
        std::lock_guard<std::mutex> lock(configuration);
        selected = image;
    }
    if (!selected.base) return nil;
    using ContextGetter = void *(*)();
    using AccountGetter = const void *(*)(void *);
    auto getContext = reinterpret_cast<ContextGetter>(selected.contextGetter);
    void *context = getContext();
    uintptr_t table = 0, accessor = 0;
    if (!wealReadOwnCaptureBytes(nullptr, reinterpret_cast<uintptr_t>(context), &table, sizeof(table)) ||
        table != selected.contextVtable ||
        !wealReadOwnCaptureBytes(nullptr, table + 0x28, &accessor, sizeof(accessor)) ||
        accessor != selected.accountAccessor) return nil;
    const void *name = reinterpret_cast<AccountGetter>(accessor)(context);
    std::array<uint8_t, 24> storage, again;
    uintptr_t address = reinterpret_cast<uintptr_t>(name);
    if (!wealReadOwnCaptureBytes(nullptr, address, storage.data(), storage.size())) return nil;
    uint64_t size = storage[23], capacity = 23;
    if (storage[23] & 0x80) {
        std::memcpy(&address, storage.data(), 8);
        std::memcpy(&size, storage.data() + 8, 8);
        std::memcpy(&capacity, storage.data() + 16, 8);
        capacity &= 0x7fffffffffffffffULL;
    }
    if (!size || size > 127 || size >= capacity) return nil;
    std::array<char, 128> value;
    if (!wealReadOwnCaptureBytes(nullptr, address, value.data(), static_cast<size_t>(size) + 1) ||
        value[size] != 0 || !weal::person({value.data(), static_cast<size_t>(size)}) ||
        !wealReadOwnCaptureBytes(nullptr, reinterpret_cast<uintptr_t>(name), again.data(), again.size()) ||
        storage != again || getContext() != context) return nil;
    return [[NSString alloc] initWithBytes:value.data() length:static_cast<size_t>(size) encoding:NSASCIIStringEncoding];
#else
    return nil;
#endif
}

weal::CallsiteResult wealInstallNetworkCapture(WEALNetworkMessage callback) {
#if defined(__arm64__)
    if (!callback) return weal::CallsiteResult::invalid;
    std::lock_guard<std::mutex> lock(configuration);
    if (installed) return weal::CallsiteResult::occupied;
    if (!image.base && !wealFindCaptureImage(image)) return weal::CallsiteResult::unsupported;
    if (!image.profile) return weal::CallsiteResult::unsupported;
    original = reinterpret_cast<Finalizer>(image.finalizer);
    observer = [callback copy];
    auto result = weal::replaceCall(image.networkCall, image.finalizer,
                                    reinterpret_cast<uintptr_t>(&messageArrived));
    installed = result == weal::CallsiteResult::installed || result == weal::CallsiteResult::protectionRestore;
    healthy = result == weal::CallsiteResult::installed;
    if (result != weal::CallsiteResult::installed) observer = nil;
    return result;
#else
    (void)callback;
    return weal::CallsiteResult::unsupported;
#endif
}

weal::CallsiteResult wealArmNetworkCaptureAtStartup(const WEALCaptureImage &selected) {
#if defined(__arm64__)
    if (!selected.base || !selected.networkCall || !selected.finalizer ||
        !selected.contextGetter || !selected.contextVtable || !selected.accountAccessor || !selected.profile)
        return weal::CallsiteResult::invalid;
    std::lock_guard<std::mutex> lock(configuration);
    if (installed || (image.base && image.base != selected.base)) return weal::CallsiteResult::occupied;
    image = selected;
    original = reinterpret_cast<Finalizer>(image.finalizer);
    observer = nil;
    auto result = weal::replaceCall(image.networkCall, image.finalizer,
                                    reinterpret_cast<uintptr_t>(&messageArrived));
    installed = result == weal::CallsiteResult::installed || result == weal::CallsiteResult::protectionRestore;
    healthy = result == weal::CallsiteResult::installed;
    return result;
#else
    (void)selected;
    return weal::CallsiteResult::unsupported;
#endif
}

bool wealSetNetworkCaptureObserver(WEALNetworkMessage callback) {
#if defined(__arm64__)
    if (!callback) return false;
    std::lock_guard<std::mutex> lock(configuration);
    if (!healthy) return false;
    observer = [callback copy];
    return true;
#else
    (void)callback;
    return false;
#endif
}

void wealStopNetworkCapture(void) {
    std::lock_guard<std::mutex> lock(configuration);
    observer = nil;
}
