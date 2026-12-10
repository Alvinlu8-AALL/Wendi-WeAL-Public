#pragma once
#import "captured-source.h"

FOUNDATION_EXPORT NSErrorDomain const WEALCaptureListenerErrorDomain;
FOUNDATION_EXPORT NSString *const WEALCaptureListenerErrorStageKey;

// Product-side rendezvous for one already selected, verified process. This
// creates a real local endpoint, not a fixture-provided connected descriptor.
// Main-thread setup only; it does not select, launch or inject a client.
@interface WEALCaptureListener : NSObject
- (instancetype)init NS_UNAVAILABLE;
+ (instancetype)new NS_UNAVAILABLE;
- (instancetype)initWithTarget:(WEALDesktopTarget *)target directory:(NSURL *)directory;
// Reports the failed setup stage and captured POSIX errno (zero for a
// non-POSIX failure). Contains no pathname, invitation or account information.
- (instancetype)initWithTarget:(WEALDesktopTarget *)target directory:(NSURL *)directory error:(NSError **)error;
// Contains an ephemeral key. Deliver privately through the approved launcher;
// never put this dictionary into argv, ordinary logs, a preference or a URL.
@property(nonatomic, readonly) NSDictionary *invitation;
// A single bounded initial handshake, before the host starts its command loop.
// Does not spin that run loop or start a chat subscription. Successful sources
// retain their connected fd independently; this listener is consumed either way.
- (id<WEALPersonalSource>)acceptSourceForConversations:(NSArray<NSString *> *)chats
                                              timeout:(NSTimeInterval)timeout;
- (void)close;
@end
