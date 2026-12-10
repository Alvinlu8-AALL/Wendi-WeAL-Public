#pragma once

#import <Foundation/Foundation.h>
#import "../receive/decoder.h"
#import "desktop-target.h"

// All callbacks run inside WeAL's companion. The source owns the object and
// all storage supplied to the decoder until receiveObject returns. Keep each
// event stable for its callback. If it carries login or desktop identity,
// it must match the scope observed at capture.
@protocol WEALPersonalEvents <NSObject>
- (BOOL)receiveObject:(const weal_receive_request *)request inChat:(NSString *)chat scope:(NSDictionary *)scope;
- (BOOL)receiveEvent:(NSDictionary *)event scope:(NSDictionary *)scope;
// Header of an incoming image (3), voice (34), video (43) or sticker (47).
// Supply the observed native_type, message_id, time (seconds), from_wxid
// (conversation), to_wxid and sender_wxid. No asset bytes are needed here.
- (BOOL)receiveMediaHeader:(NSDictionary *)header scope:(NSDictionary *)scope;
// After a confirmed logout or login replacement, first invalidate this scope
// at the source's commit point, then report the original subscription scope.
// An offline status or a failed identity read does not establish a logout.
- (void)loginEndedForScope:(NSDictionary *)scope;
// Optional outer msgsource must come from the same incoming message as request.
// A structured event may already carry its own msgsource.
- (BOOL)receiveObject:(const weal_receive_request *)request inChat:(NSString *)chat scope:(NSDictionary *)scope
            msgsource:(NSString *)msgsource;
// A source with one queue for multiple chats need not guess the chat before
// calling. Derive it from the object and apply the source's approved selection
// synchronously, before the decoder requests message ID, timestamp or content.
- (BOOL)receiveObject:(const weal_receive_request *)request scope:(NSDictionary *)scope msgsource:(NSString *)msgsource
    allowConversation:(BOOL (NS_NOESCAPE ^)(NSString *conversation))allow;
@end

@protocol WEALPersonalSource <NSObject>
// These two operations inspect the current login only. Neither starts capture.
- (NSDictionary *)status;
- (NSDictionary *)loginInfo;
// Scope contains self_id, desktop_instance and login_session_id. Compare all
// three at the source before subscribing, reading an asset or committing a send.
// A changed login stops the old subscription. Events carry their capture scope.
// The host services the main CFRunLoop in default mode between requests. Install
// run-loop subscriptions here and remove them on close, which also runs on main.
// Events accepted during subscribe are buffered until subscription succeeds
// and the host rechecks loginInfo. A failed handshake discards those events.
- (BOOL)subscribe:(NSDictionary *)scope permissions:(NSDictionary *)permissions events:(id<WEALPersonalEvents>)events;
// Address conversation_id even when the chat is closed. For automatic replies
// origin_server_id and origin_sender_id identify the incoming message and its
// author. Match them against the original when committing. sendText creates an
// ordinary bubble; sendQuote also takes server_id for the visible native quote.
- (NSDictionary *)sendText:(NSDictionary *)request;
- (NSDictionary *)sendQuote:(NSDictionary *)request;
- (NSDictionary *)receipt:(NSDictionary *)request;
- (NSData *)attachment:(NSDictionary *)request;
- (void)close;
@optional
// Discovery metadata from an authenticated prepared-client connection only.
// Reusing it never replaces the live process, peer-code or login checks.
- (NSString *)recoveryDirectory;
// Text history from selected conversations only, after explicit recovery permission.
// Returned rows are storage-only and must never enter the live callback stream.
- (void)historyText:(NSDictionary *)request completion:(void (^)(NSDictionary *result))completion;
// Separately authorized interval page. This returns stored records only.
- (void)historyIntervalPage:(NSDictionary *)request completion:(void (^)(NSDictionary *result))completion;
- (void)cancelHistoryInterval;
// Directory-only operations before subscription. Scope is rechecked at both
// IPC boundaries. A directory page never grants capture or sending permission.
- (NSDictionary *)contactPage:(NSDictionary *)request;
- (void)readContactPage:(NSDictionary *)request completion:(void (^)(NSDictionary *page))completion;
- (BOOL)selectConversations:(NSArray *)chats scope:(NSDictionary *)scope;
// End the old capture and establish a fresh authenticated connection to the
// SAME launched process. No account read, subscription or send. Used when the
// app reconnects/suspends without destroying the approved launch owner.
- (BOOL)resetConnection;
// Read only on demand. At lookup time independently verify the original's
// capture scope, conversation, sender and server ID. Return scope, header
// (same shape as receiveMediaHeader), mime and bytes from that one original.
// Start the read without blocking the main run loop, and respect max_bytes.
// Call completion once with a stable result (or nil on failure) on any queue.
- (void)mediaForIncomingMessage:(NSDictionary *)request completion:(void (^)(NSDictionary *asset))completion;
// Optional exact lookup after reconnect or cache eviction. Return an incoming
// event header and its observed capture scope, without body, attachments or a
// send. Request arguments alone are not evidence that the message exists.
- (NSDictionary *)incomingHeaderInConversation:(NSString *)chat serverID:(NSString *)serverID scope:(NSDictionary *)scope;
// Alternative for a source that owns native originals. On the calling thread,
// call inspect once while the candidate bytes are stable, or omit it on a miss.
// Supply the scope recorded at capture, even after reconnect. The host matches
// the candidate itself. The structured lookup above takes precedence if present.
- (void)inspectIncomingObjectInConversation:(NSString *)chat serverID:(NSString *)serverID scope:(NSDictionary *)scope
                                     inspect:(void (NS_NOESCAPE ^)(const weal_receive_request *, NSDictionary *captureScope))inspect;
@end

// Implement this factory in personal_wechat.mm when a concrete source exists.
// Use only the supplied process instance; the source must not select a different client.
// Opening the source must not start capture. A nil result means unsupported.
// Release peer subscriptions on companion exit, including abrupt disconnection.
id<WEALPersonalSource> WEALOpenPersonalSource(WEALDesktopTarget *target);

// Opt-in startup from an inherited, private configuration pipe. A saved path
// alone cannot call this factory. Weak linkage keeps standalone provider
// fixtures and the unsupported build usable without a launch implementation.
id<WEALPersonalSource> WEALOpenApprovedPersonalSource(NSDictionary *configuration,
    WEALDesktopTarget **target, NSString **reason) __attribute__((weak_import));
