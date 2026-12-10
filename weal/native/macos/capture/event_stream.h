#pragma once
#import <Foundation/Foundation.h>
#include <sys/types.h>

typedef NS_ENUM(NSUInteger, WEALCaptureRead) {
    WEALCaptureReadWaiting, WEALCaptureReadPacket, WEALCaptureReadClosed
};

// A dedicated, already-connected local socket, inherited from an approved
// companion. The owner must authenticate that companion before construction.
// A duplicate is owned here. No address is listened on and no token is stored.
@interface WEALCapturedEventStream : NSObject
- (instancetype)init NS_UNAVAILABLE;
+ (instancetype)new NS_UNAVAILABLE;
- (instancetype)initWithSocket:(int)socket peerPID:(pid_t)pid;
@property(nonatomic, readonly) int socketDescriptor;
@property(nonatomic, readonly, getter=isClosed) BOOL closed;
// Accepts copied decoder JSON. The wire format matches session/host.mm events.
// Bounded queue, no socket I/O on the message-construction thread. A false
// result, overflow or timed-out write closes the stream instead of losing rows.
- (BOOL)enqueueEvent:(NSData *)json;
// Control and event frames share one FIFO and the same byte/count budget.
- (BOOL)enqueueControl:(NSDictionary *)value;
// Single-reader, nonblocking, bounded input. Keeps a partial frame across calls.
// Use only from the owning run loop (never from the message callback).
- (WEALCaptureRead)readPacket:(NSData **)packet;
- (void)close;
@end
