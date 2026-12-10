#pragma once
#import <Foundation/Foundation.h>
#import "native_message_store.h"

// One recovery batch, scoped to the selected chats and the current login.
// Uses asynchronous native pages; control requests only start or poll the job.
typedef BOOL (^WEALHistoryPageReader)(NSDictionary *scope, NSString *chat, uint64_t anchor,
    WEALNativeAccountJobCompletion completion);
@interface WEALCaptureHistory : NSObject
- (instancetype)initWithScope:(NSDictionary *)scope conversations:(NSSet<NSString *> *)chats
    authorize:(BOOL (^)(void))authorize reader:(WEALHistoryPageReader)reader;
- (NSDictionary *)command:(NSString *)op arguments:(NSDictionary *)arguments;
- (void)expire;
- (void)close;
@end

typedef BOOL (^WEALHistoryIntervalReader)(NSDictionary *scope, NSString *chat, uint32_t from, uint32_t to,
    uint32_t limit, NSDictionary *cursor, WEALNativeAccountJobCompletion completion);
@interface WEALCaptureHistoryInterval : NSObject
- (instancetype)initWithScope:(NSDictionary *)scope conversations:(NSSet<NSString *> *)chats
    authorize:(BOOL (^)(void))authorize reader:(WEALHistoryIntervalReader)reader;
- (NSDictionary *)command:(NSString *)op arguments:(NSDictionary *)arguments;
- (void)expire;
- (void)close;
@end
