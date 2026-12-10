#pragma once
#import <Foundation/Foundation.h>

// Background conversion queue only. Validates the actual bounded standalone
// MP4 and decodes its video samples. Preserves original MP4 bytes; no relabeling
// or implicit transcoding. keepGoing must be thread-safe and must not read
// main-thread subscription state. Temporary input is private and removed.
NSData *wealValidatedVideo(NSData *bytes, NSUInteger limit, BOOL (^keepGoing)(void));
