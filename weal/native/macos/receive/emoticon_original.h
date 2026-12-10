#pragma once
#import <Foundation/Foundation.h>

// A public original URL from an authorized type-47 message, not a thumbnail,
// encrypted CDN credential or arbitrary URL supplied over IPC. Private output.
NSDictionary *wealEmoticonOriginalFields(NSString *xml, bool allowNativeCache = false);
// AppMsg subtype 8 carries the original emoticon hash. Only the native
// converted-cache selector is returned, with no URL or expected byte size.
NSDictionary *wealAppEmoticonOriginalFields(NSString *xml);
// Reapply the same origin/transport/hash policy at admission and download.
NSDictionary *wealPublicEmoticonResource(NSString *url, NSString *md5);
