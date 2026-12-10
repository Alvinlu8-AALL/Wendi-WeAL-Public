// Owned image resolver and forbidden-download traps. Never linked into an app.
#import "../weal/native/macos/capture/image_profile.h"
#import "../weal/native/macos/capture/native_download.h"
#import "../weal/native/macos/capture/native_emoticon_cache.h"
#import "../weal/native/macos/capture/native_contacts_query.h"
#import "../weal/native/macos/capture/native_contacts.h"
#import "../weal/native/macos/capture/native_message_store.h"
#include <cstdlib>
#include <dlfcn.h>
// This text-handshake fixture has no authorized media originals. Keep new
// transfer dependencies linkable without executing or pretending native I/O.
NSString *wealDownloadNativeAttachment(const WEALNativeAttachment &, NSUInteger,
    BOOL (^)(void), void (^)(NSData *)) { std::abort(); }
void wealCancelNativeAttachment(NSString *) { std::abort(); }
uintptr_t wealNativeImageDownloadBase(void) { return 0; }
uintptr_t wealNativeVideoDownloadBase(void) { return 0; }
uintptr_t wealNativeFileDownloadBase(void) { return 0; }
NSDictionary *wealNativeContacts(NSDictionary *) { std::abort(); }
// The owned text fixture never installs native account services. Capability
// probes remain false, and accidental calls fail instead of faking results.
bool wealNativeEmoticonCacheAvailable(void) { return false; }
bool wealCachedEmoticonOriginalValid(const WEALNativeAttachment &) { std::abort(); }
bool wealReadNativeEmoticonCache(const WEALNativeAttachment &, NSUInteger, BOOL (^)(void), void (^)(NSDictionary *)) {
    std::abort();
}
bool wealNativeContactQueryAvailable(void) { return false; }
bool wealReadNativeContactDirectory(NSDictionary *, WEALNativeAccountJobCompletion) { std::abort(); }
bool wealNativeMessageStoreAvailable(void) { return false; }
bool wealNativeHistoryIntervalAvailable(void) { return false; }
bool wealReadNativeHistoryPage(NSDictionary *, NSString *, uint64_t, uint32_t, uint32_t, WEALNativeAccountJobCompletion) {
    std::abort();
}
bool wealReadNativeHistoryIntervalPage(NSDictionary *, NSString *, uint32_t, uint32_t, uint32_t, NSDictionary *,
                                    WEALNativeAccountJobCompletion) { std::abort(); }
bool wealFindCaptureImage(WEALCaptureImage &image) {
#if defined(__arm64__)
    auto call = reinterpret_cast<uintptr_t>(dlsym(RTLD_DEFAULT, "fixtureNetworkCall"));
    auto finalizer = reinterpret_cast<uintptr_t>(dlsym(RTLD_DEFAULT, "fixtureFinalize"));
    if (!call || !finalizer) return false;
    image = {0x100000000, call, finalizer, 0, 0, 0, &weal::capture::profiles[0]};
    return true;
#else
    (void)image; return false;
#endif
}
