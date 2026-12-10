#pragma once
#import <Foundation/Foundation.h>

// Private, temporary SQLite storage for this client process/login. Survives a
// companion reconnect, not a client exit. Contains immutable routing/digests
// and receipts only; never outgoing bodies, quote XML or media credentials.
// Storage errors disable new native submissions; an unreadable entry is never
// treated as permission to repeat a send. Memory use is bounded independently
// of the lifetime number of tasks. Each ledger has a 512 MiB ceiling; reaching
// it or exhausting disk stops new submissions without deleting deduplication.
@interface WEALTaskLedger : NSObject
@property(nonatomic, readonly) BOOL healthy;
- (NSDictionary *)task:(NSString *)taskID;
- (BOOL)reserve:(NSString *)taskID binding:(NSDictionary *)binding;
- (BOOL)store:(NSDictionary *)task;
- (BOOL)hasOtherNativeID:(NSString *)nativeID serverID:(NSString *)serverID
                  chat:(NSString *)chat excluding:(NSString *)taskID;
@end
