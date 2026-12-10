#pragma once
#import "native_download.h"

// Exact-image startup metadata only. No curl initialization, download or login
// access from the dyld callback. Runtime transport checks occur at consumption.
bool wealPrepareNativeEmoticonAtStartup(const WEALCaptureImage &image);
uintptr_t wealNativeEmoticonBase(void);
// Lazy system-transport initialization outside the dyld callback. No network.
bool wealPublicEmoticonRuntimeAvailable(void);
bool wealNativeEmoticonAttachment(NSDictionary *decoded, NSDictionary *scope,
                                 uintptr_t imageBase, WEALNativeAttachment &output);
bool wealPublicEmoticonOriginalValid(const WEALNativeAttachment &original);
// Shared validation for bytes already obtained from an admitted original.
// Cache padding is removed only when the remaining bytes match its digest.
NSDictionary *wealValidateEmoticonBytes(NSData *bytes, NSString *md5, NSUInteger limit,
    BOOL cachePadding, BOOL (^keepGoing)(void), BOOL convertedCache = NO);

// Background queue only. Standard public CDN transport, NOT a WeChat native
// authenticated download. No redirects, proxy, cookies or login credentials.
// Returns immutable original bytes and actual MIME after bounded frame decode.
// keepGoing is thread-safe and never invokes the main-thread account accessor.
NSDictionary *wealReadPublicEmoticon(const WEALNativeAttachment &original, NSUInteger limit,
                                    BOOL (^keepGoing)(void));
