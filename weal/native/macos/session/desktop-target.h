#pragma once
#import <Foundation/Foundation.h>
@class NSRunningApplication;

// One running, independently verified copy of the official desktop client.
// Identifies a process instance. Login identity must come from the message source.
@interface WEALDesktopTarget : NSObject
@property(nonatomic, readonly) pid_t pid;
@property(nonatomic, readonly) NSDictionary *instance;
+ (instancetype)runningTargetWithError:(NSString **)reason;
// Lightweight per-event check for a target whose identity was verified at bind.
- (BOOL)isSameProcess;
- (BOOL)matchesApplication:(NSRunningApplication *)application;
- (BOOL)isCurrent;
@end
