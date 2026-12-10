#import "entry.h"
#import "control.h"
#include "../capture/image_profile.h"
#import "../capture/login_lifecycle.h"
#import "../capture/native_sender.h"
#import "../capture/native_contacts.h"
#import "../capture/native_contacts_query.h"
#import "../capture/native_message_store.h"
#import "../capture/native_sent_text.h"
#import "../capture/native_download.h"
#import "../capture/native_emoticon.h"
#import "../capture/native_emoticon_cache.h"
#include <mach-o/dyld.h>
#include <pthread.h>
#include <dlfcn.h>
#include <atomic>
#include <cstdlib>
#include <cstring>
#include <limits.h>
#include "../image-identities.h"
#include "../loading-policy.h"
WEAL_EMIT_IMAGE_IDENTITIES();
WEAL_EMIT_LOADING_POLICY();

namespace {
// Trivial initialization only: dyld calls registered observers synchronously.
std::atomic<WEALLoaderState> state{WEALLoaderState::waitingForImage};

#if defined(__arm64__)
std::atomic<bool> enumerating{true};
bool isClientMain() {
    // libwxld is shared with WeChatHelper/XPlayer. Their load of this dylib
    // must not arm hooks, register dyld observers or consume inherited fd 3.
    // Use bounded C paths before any Foundation/core initialization. Merely
    // matching the process name or bundle identifier would be insufficient.
    char executable[PATH_MAX], actual[PATH_MAX], library[PATH_MAX], expected[PATH_MAX];
    uint32_t size = sizeof(executable);
    Dl_info location = {};
    if (_NSGetExecutablePath(executable, &size) || !realpath(executable, actual) ||
        !dladdr(reinterpret_cast<const void *>(&WEALLoaderGetState), &location) ||
        !location.dli_fname || !realpath(location.dli_fname, library)) return false;
    constexpr char suffix[] = "/Contents/Frameworks/WeAL/libWeALLoader.dylib";
    constexpr char main[] = "/Contents/MacOS/WeChat";
    size_t length = std::strlen(library);
    if (length <= sizeof(suffix) - 1 ||
        std::strcmp(library + length - (sizeof(suffix) - 1), suffix)) return false;
    size_t prefix = length - (sizeof(suffix) - 1);
    if (prefix + sizeof(main) > sizeof(library)) return false;
    std::memcpy(library + prefix, main, sizeof(main));
    return realpath(library, expected) && std::strcmp(actual, expected) == 0;
}
bool corePath(const char *path) {
    // This is only a cheap candidate filter. The resolver checks the complete
    // original slice digest, UUID, CPU and actual mapped instructions.
    constexpr char suffix[] = "/Contents/Resources/wechat.dylib";
    if (!path) return false;
    size_t length = std::strlen(path);
    return length >= sizeof(suffix) - 1 &&
        std::strcmp(path + length - (sizeof(suffix) - 1), suffix) == 0;
}

void addedImage(const mach_header *header, intptr_t) {
    if (state.load(std::memory_order_acquire) != WEALLoaderState::waitingForImage) return;
    Dl_info location = {};
    if (!header || !dladdr(header, &location) || !corePath(location.dli_fname)) return;
    // register_func_for_add_image first replays ALREADY loaded images. Their
    // initializers may have run. Never infer quiescence from a fresh channel.
    if (enumerating.load(std::memory_order_acquire)) {
        state.store(WEALLoaderState::imageAlreadyLoaded, std::memory_order_release);
        return;
    }
    if (!pthread_main_np()) {
        state.store(WEALLoaderState::wrongThread, std::memory_order_release);
        return;
    }
    WEALCaptureImage image;
    if (!wealResolveCaptureImage(header, location.dli_fname, image)) {
        state.store(WEALLoaderState::unsupportedImage, std::memory_order_release);
        return;
    }
    // A future-image notification is synchronous, after binding and before
    // initializers. No queue/timer retry is allowed to move this patch later.
    // Sending preflight only reads exact mapped code. Failure leaves receive
    // available but no sender; it never creates a native request at startup.
    wealPrepareNativeSenderAtStartup(image);
    wealPrepareNativeContactsAtStartup(image);
    wealPrepareNativeContactQueryAtStartup(image);
    wealPrepareNativeMessageStoreAtStartup(image);
    wealPrepareNativeDownloadAtStartup(image);
    wealPrepareNativeEmoticonAtStartup(image);
    wealPrepareNativeEmoticonCacheAtStartup(image);
    auto result = wealArmNetworkCaptureAtStartup(image);
    if (result == weal::CallsiteResult::protectionRestore) std::abort();
    if (result == weal::CallsiteResult::installed) result = wealArmLoginLifecycleAtStartup(image);
    if (result == weal::CallsiteResult::protectionRestore) std::abort();
    if (result == weal::CallsiteResult::installed && image.profile->build == weal::capture::Build::v270645) {
        // This follows all code fingerprints: the observer redirects calls in
        // a function also reviewed by the stored-send preflight above.
        auto sent = wealArmNativeSentTextAtStartup(image);
        if (sent == weal::CallsiteResult::protectionRestore) std::abort();
        // Its own readiness controls sent-text sync. A missing optional
        // observer does not claim success or disable incoming capture.
    }
    state.store(result == weal::CallsiteResult::installed ? WEALLoaderState::armed :
        WEALLoaderState::patchFailed, std::memory_order_release);
}
#endif

__attribute__((constructor)) void prepareLoader() {
#if defined(__arm64__)
    if (!isClientMain()) { state.store(WEALLoaderState::ignoredProcess); return; }
    if (!pthread_main_np()) { state.store(WEALLoaderState::wrongThread); return; }
    // Pin before registering a callback (dyld has no unregister API). This
    // retains the loader and its linked capture/receive dependencies for exit.
    // No dlopen, Foundation objects, account access, IPC, or waits in addedImage.
    Dl_info location = {};
    if (!dladdr(reinterpret_cast<const void *>(&WEALLoaderGetState), &location) || !location.dli_fname ||
        !dlopen(location.dli_fname, RTLD_NOW | RTLD_LOCAL | RTLD_NODELETE)) {
        state.store(WEALLoaderState::cannotPin);
        return;
    }
    _dyld_register_func_for_add_image(addedImage);
    enumerating.store(false, std::memory_order_release);
    wealScheduleInheritedControl();
#else
    state.store(WEALLoaderState::unsupportedArchitecture);
#endif
}
}

extern "C" WEALLoaderState WEALLoaderGetState(void) {
    return state.load(std::memory_order_acquire);
}

extern "C" WEALCaptureSession *WEALLoaderOpenChannel(int socket, pid_t companion,
    NSString *key, WEALCaptureLoginSnapshot snapshot, id<WEALCaptureNativeSender> sender,
    weal::CallsiteResult *result) {
    if (result) *result = weal::CallsiteResult::unsupported;
    if (WEALLoaderGetState() != WEALLoaderState::armed || !NSThread.isMainThread || !snapshot) return nil;
    return WEALCaptureBeginWithSender(socket, companion, key, snapshot, sender, false, result);
}
