#pragma once
#import "native_download.h"

// Exact 270645 cache lookup, executed only for an admitted original's digest
// on its current account scheduler. No cache path or resource material crosses
// IPC. The native reader may remove an invalid cache file as the client does.
bool wealPrepareNativeEmoticonCacheAtStartup(const WEALCaptureImage &image);
bool wealNativeEmoticonCacheAvailable(void);
bool wealCachedEmoticonOriginalValid(const WEALNativeAttachment &original);
bool wealReadNativeEmoticonCache(const WEALNativeAttachment &original, NSUInteger limit,
    BOOL (^authorize)(void), void (^completion)(NSDictionary *resource));
