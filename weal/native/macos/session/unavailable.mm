#import "provider.h"

// Default build has no source for the official client's login or conversations.
id<WEALPersonalSource> WEALOpenPersonalSource(WEALDesktopTarget *) { return nil; }

id<WEALPersonalSource> WEALOpenApprovedPersonalSource(NSDictionary *,
    WEALDesktopTarget **target, NSString **reason) {
    if (target) *target = nil;
    if (reason) *reason = @"architecture_unsupported";
    return nil;
}
