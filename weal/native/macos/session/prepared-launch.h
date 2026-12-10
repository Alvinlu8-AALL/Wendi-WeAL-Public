#pragma once
#import "provider.h"

// Explicit, separately user-approved launch of a prepared copy. The opt-in
// production factory calls this; discovery never does. This does not prepare/re-sign a
// bundle or quit an existing client. Main-thread APIs in the companion process.
@interface WEALPreparedLaunch : NSObject
- (instancetype)init NS_UNAVAILABLE;
+ (instancetype)new NS_UNAVAILABLE;
- (instancetype)initWithApprovedBundle:(NSURL *)bundle mainSHA256:(NSString *)sha256 error:(NSString **)reason;
// Reconnect only to an exact already-running prepared process; never launch a
// different process when recovering an established session.
- (instancetype)initWithApprovedBundle:(NSURL *)bundle mainSHA256:(NSString *)sha256
                         onlyInstance:(NSDictionary *)instance error:(NSString **)reason;
- (instancetype)initWithApprovedBundle:(NSURL *)bundle mainSHA256:(NSString *)sha256
                         onlyInstance:(NSDictionary *)instance recoveryDirectory:(NSURL *)directory
                                error:(NSString **)reason;
@property(nonatomic, readonly) pid_t pid;
@property(nonatomic, readonly) WEALDesktopTarget *target;
@property(nonatomic, readonly) NSURL *recoveryDirectory;
// Waits up to ten seconds for the child to register, then transfers one fresh
// invitation privately and accepts its capture connection. No chat subscription.
- (id<WEALPersonalSource>)openSourceForConversations:(NSArray<NSString *> *)chats
                                         directory:(NSURL *)directory error:(NSString **)reason;
// Close capture/control only. Leave the client and its login running normally.
- (void)close;
@end
