#pragma once
#import <Foundation/Foundation.h>

// Independently observed login scope, synchronized with the native login commit
// point. Unknown is nil; a reconnect must not create a new login generation.
typedef NSDictionary *(^WEALCaptureLoginSnapshot)(void);

// Version-specific binding. Implementations
// must run on the native submission thread (currently main), address the exact
// conversation without UI/clipboard operations, and not spin the run loop. A
// non-nil result is evidence, NOT permission to queue a later unchecked send.
// Return {state, native_id[, server_id]} only from the corresponding native
// operation. Nil means an unknown outcome. Never infer delivery from submission.
@protocol WEALCaptureNativeSender <NSObject>
- (NSDictionary *)capabilities; // text / quote booleans and optional quote_media_kinds
- (NSDictionary *)submit:(NSDictionary *)command;
- (NSDictionary *)receipt:(NSDictionary *)command;
@optional
- (BOOL)requiresCapturedQuoteText;
@end

// Retained for the whole loaded-process lifetime, including IPC disconnects.
// Keeps routing IDs/digests; a separate bounded, subscription-scoped cache
// supplies exact text, card and authorized file originals for native quotes.
// Revocation clears the originals.
@interface WEALCaptureSendGate : NSObject
- (instancetype)init NS_UNAVAILABLE;
+ (instancetype)new NS_UNAVAILABLE;
- (instancetype)initWithSender:(id<WEALCaptureNativeSender>)sender snapshot:(WEALCaptureLoginSnapshot)snapshot;
- (NSDictionary *)capabilities;
- (void)rememberIncoming:(NSDictionary *)event scope:(NSDictionary *)scope;
- (void)rememberIncoming:(NSDictionary *)event scope:(NSDictionary *)scope retainQuoteText:(BOOL)retain;
// original is supplied only by the native capture decoder, before IPC. It is
// never accepted from a sender request or reconstructed from a visible preview.
- (void)rememberIncoming:(NSDictionary *)event scope:(NSDictionary *)scope original:(NSDictionary *)original;
- (void)clearQuoteOriginals;
- (NSDictionary *)submit:(NSDictionary *)request scope:(NSDictionary *)scope quote:(BOOL)quote;
- (NSDictionary *)receipt:(NSDictionary *)request scope:(NSDictionary *)scope conversations:(NSSet *)chats;
@end
