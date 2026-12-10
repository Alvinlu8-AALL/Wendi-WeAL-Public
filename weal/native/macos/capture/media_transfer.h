#pragma once
#import "native_download.h"

// Private capture-process entry. Only a native-original adapter may call
// remember; credentials and native task options are never accepted over IPC.
// Image/video/file adapters supply pinned 270604 C2C originals. The separate
// type-47 adapter carries only its public original URL/digest; it is never
// dispatched to the authenticated C2C downloader or exported over IPC.
@interface WEALCaptureMedia : NSObject
// All methods except close are main-thread only. close revokes immediately
// from any thread and schedules native cancellation and cleanup on main.
- (instancetype)initWithScope:(NSDictionary *)scope kinds:(NSArray<NSString *> *)kinds authorize:(BOOL (^)(void))authorize;
- (BOOL)remember:(const WEALNativeAttachment &)original header:(NSDictionary *)header;
// Main thread. Each request is already bound to the session's subscription.
// begin starts the original's applicable transport only after exact matching.
- (NSDictionary *)command:(NSString *)operation arguments:(NSDictionary *)arguments;
- (void)expire;
- (void)close;
@end
