#pragma once
#import <Foundation/Foundation.h>
#include "image_profile.h"

NS_ASSUME_NONNULL_BEGIN

// The scheduler, login context and service registry are held by native shared
// ownership until the job returns. Only use these addresses inside the job.
// isCurrent takes no account data and never holds the lifecycle lock over an
// await. A result from an ended/replaced login is discarded before completion.
@interface WEALNativeAccountContext : NSObject
@property(nonatomic, readonly) uintptr_t imageBase;
@property(nonatomic, readonly) uintptr_t root;
@property(nonatomic, readonly) uintptr_t loginContext;
@property(nonatomic, readonly) uintptr_t serviceRegistry;
@property(nonatomic, readonly, copy) NSDictionary *scope;
- (BOOL)isCurrent;
@end

typedef id _Nullable (^WEALNativeAccountJob)(WEALNativeAccountContext *context);
typedef void (^WEALNativeAccountJobCompletion)(id _Nullable result, NSString * _Nullable error);

// Exact builds 270645 / 270688 (270688: stored text/quote send and receipt only).
// Read-only code preflight, before image initializers.
// Does not inspect an account, schedule a job or enable a public capability.
bool wealPrepareNativeMessageStoreAtStartup(const WEALCaptureImage &image);
bool wealNativeMessageStoreAvailable(void);
bool wealNativeHistoryIntervalAvailable(void);
bool wealNativeStoredSendAvailable(void);

// Submit on main, after the caller has checked the operation's per-chat scope.
// Uses the client's retained root scheduler and native coroutine factory, not
// a fabricated coroutine TLS value. Returns false if no job was submitted.
// Accepted jobs complete on main, including cancellation / stale-login errors.
bool wealScheduleNativeAccountJob(NSDictionary *scope, WEALNativeAccountJob job,
                                 WEALNativeAccountJobCompletion completion);

// One native get_messages_around page for an already selected conversation.
// anchor must be a known nonzero server ID; before + after is at most 100.
// Returns PRIVATE text projections, not OneBot live events: a caller must
// apply history/read permissions and direction rules before publishing them.
// Only native type 1 content is copied. Other types have routing/ID headers and
// content_omitted=true so a text-only recovery does not read media/card XML.
// No database file is opened, no key is extracted and no history completeness
// claim is inferred from the page size. The native manager may refresh caches.
bool wealReadNativeHistoryPage(NSDictionary *scope, NSString *conversation,
    uint64_t anchor, uint32_t before, uint32_t after, WEALNativeAccountJobCompletion completion);

// Read one explicit, authorized chat interval from the retained MessageManager.
// Seconds are [from, to). A cursor is private to that chat, interval and login.
// Preserve and reuse only a cursor returned by the previous successful page.
// Results include ordinary text, visible link/file/quote text or plain notices,
// and routed headers for other types. No raw card XML or attachment data.
// `complete` is always false.
bool wealReadNativeHistoryIntervalPage(NSDictionary *scope, NSString *conversation,
    uint32_t from, uint32_t to, uint32_t limit, NSDictionary * _Nullable cursor,
    WEALNativeAccountJobCompletion completion);

// Complete native client send path (including local insertion and session
// notifications). The caller must already have authorized this conversation.
// quote is an immutable captured source descriptor, or nil for plain text.
// Completion returns a native local key after insertion, NOT a server receipt.
// It is never safe to retry an accepted submission merely because no key was
// returned. The native queue can still own the task when its scope ends.
bool wealSubmitNativeStoredMessage(NSDictionary *scope, NSString *conversation,
    NSString *text, NSDictionary * _Nullable quote, WEALNativeAccountJobCompletion completion);

// Query only the exact local key returned by the above submission. Copies
// routing/state/server ID, never message text. A server_accepted result requires
// native state 2 plus a nonzero server ID on that same outgoing local message.
bool wealReadNativeStoredSendReceipt(NSDictionary *scope, NSDictionary *localKey,
    WEALNativeAccountJobCompletion completion);

NS_ASSUME_NONNULL_END
