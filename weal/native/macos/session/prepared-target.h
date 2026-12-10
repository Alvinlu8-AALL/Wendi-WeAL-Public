#pragma once
#import "desktop-target.h"

@interface WEALDesktopTarget (PreparedClient)
// Validates the sealed copy before a separately authorized launch. Returns
// bundle_url, requirement and manifest; does not select/start any process.
+ (NSDictionary *)approvedPreparedClientAtURL:(NSURL *)bundleURL mainSHA256:(NSString *)sha256;
// Explicit alternative for a locally prepared, user-approved client copy. The
// launcher records the signed main executable's SHA-256 when preparation ends;
// expectedMainSHA256 MUST come from that approved record, never the live peer.
// This does not start a process or make arbitrary ad-hoc apps discoverable.
+ (instancetype)preparedTargetWithPID:(pid_t)pid bundleURL:(NSURL *)bundleURL
                  expectedMainSHA256:(NSString *)expectedMainSHA256 error:(NSString **)reason;
@end
