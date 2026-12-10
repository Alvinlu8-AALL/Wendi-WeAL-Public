#import "send_gate.h"
#import "task_ledger.h"
#import "../quote-media.h"
#import "../session/message-id.h"
#include "../identifiers.h"
#include <CommonCrypto/CommonDigest.h>

namespace {
bool yes(id value) { return value && CFGetTypeID((__bridge CFTypeRef)value) == CFBooleanGetTypeID() && [value boolValue]; }
NSString *digest(NSString *text) {
    NSData *data = [text dataUsingEncoding:NSUTF8StringEncoding allowLossyConversion:NO];
    if (!data || !data.length || data.length > 64000) return nil;
    unsigned char bytes[CC_SHA256_DIGEST_LENGTH];
    CC_SHA256(data.bytes, (CC_LONG)data.length, bytes);
    NSMutableString *result = [NSMutableString stringWithCapacity:64];
    for (unsigned char value : bytes) [result appendFormat:@"%02x", value];
    return result;
}
NSDictionary *freeze(NSDictionary *value) {
    if (![value isKindOfClass:NSDictionary.class] || ![NSJSONSerialization isValidJSONObject:value]) return nil;
    NSData *data = [NSJSONSerialization dataWithJSONObject:value options:0 error:nullptr];
    return data.length <= 262144 ? [NSJSONSerialization JSONObjectWithData:data options:0 error:nullptr] : nil;
}
NSDictionary *unknown(void) { return @{@"receipt":NSNull.null}; }
NSDictionary *snapshot(WEALCaptureLoginSnapshot provider) {
    @try { try { return freeze(provider()); } catch (...) { return nil; } }
    @catch (NSException *) { return nil; }
}
}

@implementation WEALCaptureSendGate {
    id<WEALCaptureNativeSender> _sender;
    WEALCaptureLoginSnapshot _snapshot;
    NSDictionary *_scope;
    NSMutableDictionary<NSArray *, NSString *> *_originals;
    NSMutableArray<NSArray *> *_order;
    WEALTaskLedger *_tasks;
    NSMutableDictionary<NSArray *, NSDictionary *> *_quoteText;
    NSUInteger _quoteBytes;
}
- (instancetype)initWithSender:(id<WEALCaptureNativeSender>)sender snapshot:(WEALCaptureLoginSnapshot)snapshot {
    if (!(self = [super init]) || !NSThread.isMainThread || !sender || !snapshot) return nil;
    _sender = sender; _snapshot = [snapshot copy];
    _originals = [NSMutableDictionary new]; _order = [NSMutableArray new]; _tasks = [WEALTaskLedger new];
    if (!_tasks) return nil;
    _quoteText = [NSMutableDictionary new];
    return self;
}
- (BOOL)matches:(NSDictionary *)scope {
    // Called again immediately before the native submission, never just when
    // a request arrives on IPC. Unknown leaves deduplication history intact.
    NSDictionary *observed = snapshot(_snapshot);
    if (!scope || ![scope isEqual:observed]) return NO;
    if (_scope && ![_scope isEqual:scope]) {
        [_originals removeAllObjects]; [_order removeAllObjects]; _tasks = [WEALTaskLedger new];
        [self clearQuoteOriginals];
    }
    _scope = observed;
    return _tasks.healthy;
}
- (NSDictionary *)capabilities {
    if (!NSThread.isMainThread || !_tasks.healthy) return @{};
    @try {
        NSDictionary *raw = nil;
        try { raw = freeze([_sender capabilities]); } catch (...) { return @{}; }
        BOOL quote = yes(raw[@"text"]) && yes(raw[@"quote"]);
        return @{@"scoped_text":@(yes(raw[@"text"])), @"native_quote":@(quote), @"send_receipts":@(yes(raw[@"text"])),
                 @"private_quote_cards":@(quote && yes(raw[@"private_quote_cards"])), @"quote_media_kinds":quote ? wealQuoteMediaSubset(raw[@"quote_media_kinds"], @[@"image", @"voice", @"video", @"emoticon", @"file"]) : @[]};
    } @catch (NSException *) { return @{}; }
}
- (void)rememberIncoming:(NSDictionary *)event scope:(NSDictionary *)scope {
    [self rememberIncoming:event scope:scope retainQuoteText:NO];
}
- (void)clearQuoteOriginals {
    @synchronized (self) { [_quoteText removeAllObjects]; _quoteBytes = 0; }
}
- (void)removeQuoteText:(NSArray *)key {
    NSString *text = _quoteText[key][@"text"];
    _quoteBytes -= [text lengthOfBytesUsingEncoding:NSUTF8StringEncoding] +
        [_quoteText[key][@"source_xml"] lengthOfBytesUsingEncoding:NSUTF8StringEncoding];
    [_quoteText removeObjectForKey:key];
}
- (void)rememberIncoming:(NSDictionary *)event scope:(NSDictionary *)scope retainQuoteText:(BOOL)retain {
    NSDictionary *original = nil;
    if (retain) {
        id parts = event[@"message"];
        NSDictionary *part = [parts isKindOfClass:NSArray.class] && [parts count] == 1 ? parts[0] : nil;
        NSString *body = [part[@"type"] isEqual:@"text"] ? part[@"data"][@"text"] : nil;
        if ([body isKindOfClass:NSString.class] && [event[@"message_type"] isEqual:@"group"]) {
            NSString *author = event[@"user_id"];
            NSString *prefix = [author stringByAppendingString:@":\n"];
            NSString *crlf = [author stringByAppendingString:@":\r\n"];
            body = [body hasPrefix:prefix] ? [body substringFromIndex:prefix.length] :
                ([body hasPrefix:crlf] ? [body substringFromIndex:crlf.length] : nil);
        }
        if ([body isKindOfClass:NSString.class]) original = @{@"type":@"1", @"text":body};
    }
    [self rememberIncoming:event scope:scope original:original];
}
- (void)rememberIncoming:(NSDictionary *)event scope:(NSDictionary *)scope original:(NSDictionary *)original {
    @synchronized (self) {
        if (![self matches:scope] || ![event[@"post_type"] isEqual:@"message"] || yes(event[@"is_self"]) ||
            ![event[@"self_id"] isEqual:scope[@"self_id"]] ||
            ![event[@"desktop_instance"] isEqual:scope[@"desktop_instance"]] ||
            ![event[@"login_session_id"] isEqual:scope[@"login_session_id"]]) return;
        NSString *author = event[@"user_id"], *message = incomingServerID(event[@"message_id"]);
        BOOL group = [event[@"message_type"] isEqual:@"group"];
        NSString *chat = group ? event[@"group_id"] : author;
        if ((!group && ![event[@"message_type"] isEqual:@"private"]) || !message ||
            !weal::person(weal::identifierBytes(author)) || [author isEqual:scope[@"self_id"]] ||
            (group && !weal::room(weal::identifierBytes(chat))) || ![event[@"target_id"] isEqual:chat]) return;
        NSArray *key = @[[chat copy], message];
        NSString *previous = _originals[key];
        if (previous && ![previous isEqual:author]) { _originals[key] = @""; [self removeQuoteText:key]; return; }
        if (!previous) [_order addObject:key];
        _originals[key] = [author copy];
        if ([original isKindOfClass:NSDictionary.class]) {
            NSString *body = original[@"text"], *type = original[@"type"];
            NSUInteger bytes = [body isKindOfClass:NSString.class] ? [body lengthOfBytesUsingEncoding:NSUTF8StringEncoding] : 0;
            id parts = event[@"message"];
            NSDictionary *part = [parts isKindOfClass:NSArray.class] && [parts count] == 1 ? parts[0] : nil;
            id mediaKind = original[@"media_kind"];
            uint32_t mediaType = wealQuoteMediaType(mediaKind);
            BOOL supportedMedia = mediaType && [type isEqual:[NSString stringWithFormat:@"%u", mediaType]] &&
                [part[@"type"] isEqual:@"weal_native_media"] && [part[@"data"][@"kind"] isEqual:mediaKind] &&
                [event[@"native_type"] isEqual:@(mediaType)] &&
                [original[@"server_id"] isEqual:message] && [original[@"author"] isEqual:author] &&
                [original[@"conversation"] isEqual:chat] &&
                (mediaType != 49 || ([event[@"native_subtype"] isEqual:@6] &&
                 [original[@"file_name"] isEqual:part[@"data"][@"name"]]));
            BOOL reference = [part[@"type"] isEqual:@"weal_text_quote"] || [part[@"type"] isEqual:@"weal_card_quote"];
            BOOL privateCard = !group && reference && !mediaKind && [type isEqual:@"49"] &&
                [event[@"native_type"] isEqual:@49] && [event[@"native_subtype"] isEqual:@57] && [original[@"app_subtype"] isEqual:@57];
            BOOL supported = supportedMedia || privateCard || (!mediaKind && !original[@"app_subtype"] &&
                (([type isEqual:@"1"] && [part[@"type"] isEqual:@"text"]) ||
                 ([type isEqual:@"49"] && ([part[@"type"] isEqual:@"weal_link_card"] || (group && reference)))));
            NSString *source = original[@"source_xml"];
            if (source && (![source isKindOfClass:NSString.class] ||
                [source lengthOfBytesUsingEncoding:NSUTF8StringEncoding] > 32768)) supported = NO;
            if (supported && bytes && bytes <= ([type isEqual:@"1"] ? 64000U : 65536U)) {
                NSMutableDictionary *owned = [@{@"type":[type copy], @"text":[body copy]} mutableCopy];
                if (privateCard) owned[@"app_subtype"] = @57;
                if (supportedMedia) {
                    owned[@"media_kind"] = mediaKind;
                    for (NSString *field in @[@"source_xml", @"created_at", @"from_user", @"chat_user"])
                        if (original[field]) owned[field] = [original[field] copy];
                    bytes += [source lengthOfBytesUsingEncoding:NSUTF8StringEncoding];
                }
                if (_quoteText[key] && ![_quoteText[key] isEqual:owned]) {
                    _originals[key] = @""; [self removeQuoteText:key]; return;
                }
                [self removeQuoteText:key];
                _quoteText[key] = owned; _quoteBytes += bytes;
                for (NSArray *old in _order) {
                    if (_quoteBytes <= 2 * 1024 * 1024) break;
                    [self removeQuoteText:old];
                }
            }
        }
        if (_order.count > 1024) {
            [self removeQuoteText:_order[0]];
            [_originals removeObjectForKey:_order[0]]; [_order removeObjectAtIndex:0];
        }
    }
}
- (NSDictionary *)evidence:(NSDictionary *)result forTask:(NSMutableDictionary *)task {
    NSDictionary *binding = task[@"binding"], *prior = task[@"receipt"];
    if ([task[@"conflict"] boolValue]) return unknown();
    result = freeze(result);
    if ([result[@"state"] isEqual:@"conflict"]) { task[@"conflict"] = @YES; [_tasks store:task]; return unknown(); }
    NSString *state = result[@"state"], *nativeID = result[@"native_id"], *serverID = result[@"server_id"];
    if (!validServerID(nativeID) ||
        (!(([state isEqual:@"native_queued"] || [state isEqual:@"native_failed"]) && !serverID) &&
         !([state isEqual:@"server_accepted"] && validServerID(serverID) && ![serverID isEqual:binding[@"quoted_server_id"]])))
        return prior ? @{@"receipt":prior} : unknown();
    BOOL failed = [state isEqual:@"native_failed"], priorFailed = [prior[@"state"] isEqual:@"native_failed"];
    if (prior && (![prior[@"native_id"] isEqual:nativeID] ||
                  (prior[@"server_id"] && serverID && ![prior[@"server_id"] isEqual:serverID]) ||
                  (priorFailed && serverID) || (prior[@"server_id"] && failed))) {
        task[@"conflict"] = @YES;
        [_tasks store:task];
        return unknown();
    }
    // One native operation cannot be claimed by two independent tasks.
    if ([_tasks hasOtherNativeID:nativeID serverID:serverID chat:binding[@"conversation_id"] excluding:binding[@"task_id"]]) {
        task[@"conflict"] = @YES; [_tasks store:task]; return unknown();
    }
    if ((prior[@"server_id"] || priorFailed) && [state isEqual:@"native_queued"]) return @{@"receipt":prior};
    NSMutableDictionary *receipt = [binding mutableCopy];
    [receipt addEntriesFromDictionary:@{@"native_id":nativeID, @"state":state}];
    if (serverID) receipt[@"server_id"] = serverID;
    task[@"receipt"] = [receipt copy];
    return [_tasks store:task] ? @{@"receipt":task[@"receipt"]} : unknown();
}
- (NSDictionary *)submit:(NSDictionary *)request scope:(NSDictionary *)scope quote:(BOOL)quote {
    if (!NSThread.isMainThread) return nil;
    @synchronized (self) {
        request = freeze(request);
        if (![self matches:scope]) return nil;
        for (NSString *key in @[@"self_id", @"desktop_instance", @"login_session_id"])
            if (![request[key] isEqual:scope[key]]) return nil;
        NSString *taskID = request[@"task_id"], *chat = request[@"conversation_id"], *text = request[@"text"];
        NSString *origin = request[@"origin_server_id"], *author = request[@"origin_sender_id"];
        NSString *quoted = request[@"server_id"];
        id quotedMedia = request[@"quoted_media_kind"], quotedCard = request[@"quoted_card_subtype"];
        auto target = weal::identifierBytes(chat);
        if ((!weal::person(target) && !weal::room(target)) || [chat isEqual:scope[@"self_id"]] ||
            ![taskID isKindOfClass:NSString.class] || taskID.length != 36 || ![[NSUUID alloc] initWithUUIDString:taskID] ||
            ![text isKindOfClass:NSString.class] || text.length > 16000 ||
            ![text stringByTrimmingCharactersInSet:NSCharacterSet.whitespaceAndNewlineCharacterSet].length ||
            [text rangeOfString:[NSString stringWithFormat:@"%C", (unichar)0]].location != NSNotFound ||
            (quote ? !validServerID(quoted) : quoted != nil) || (origin != nil) != (author != nil) ||
            (quotedMedia && (!quote || !origin || !wealQuoteMediaType(quotedMedia))) ||
            (quotedCard && (!quote || !origin || quotedMedia || !weal::person(target) || ![quotedCard isEqual:@57]))) return nil;
        NSString *hash = digest(text);
        if (!hash || (origin && (!validServerID(origin) || !weal::person(weal::identifierBytes(author)))) ||
            (quote && origin && ![origin isEqual:quoted])) return nil;
        NSMutableDictionary *binding = [scope mutableCopy];
        [binding addEntriesFromDictionary:@{@"task_id":[taskID lowercaseString], @"kind":quote ? @"quote" : @"text",
            @"conversation_id":chat, @"text_sha256":hash}];
        if (quote) binding[@"quoted_server_id"] = quoted;
        if (quotedMedia) binding[@"quoted_media_kind"] = quotedMedia;
        if (quotedCard) binding[@"quoted_card_subtype"] = quotedCard;
        if (origin) { binding[@"origin_server_id"] = origin; binding[@"origin_sender_id"] = author; }
        taskID = binding[@"task_id"];
        NSMutableDictionary *previous = [[_tasks task:taskID] mutableCopy];
        if (previous) return [previous[@"binding"] isEqual:binding] ?
            (previous[@"receipt"] && ![previous[@"conflict"] boolValue] ? @{@"receipt":previous[@"receipt"]} : unknown()) : nil;
        // Entries are not evicted on timeout or IPC reconnect: doing so could
        // turn an unacknowledged submission into a second real message.
        NSDictionary *capabilities = [self capabilities];
        if (!_tasks.healthy || !yes(capabilities[quote ? @"native_quote" : @"scoped_text"]) ||
            (quotedMedia && ![capabilities[@"quote_media_kinds"] containsObject:quotedMedia]) ||
            (quotedCard && !yes(capabilities[@"private_quote_cards"]))) return nil;
        NSString *captured = origin || quote ? _originals[@[chat, origin ?: quoted]] : nil;
        if ((origin || quote) && (!captured.length || (origin && ![captured isEqual:author]))) return nil;
        NSDictionary *originalText = quote ? _quoteText[@[chat, quoted]] : nil;
        if ((quotedMedia || originalText[@"media_kind"]) && ![quotedMedia isEqual:originalText[@"media_kind"]]) return nil;
        if ((quotedCard || originalText[@"app_subtype"]) && ![quotedCard isEqual:originalText[@"app_subtype"]]) return nil;
        if (quote && [_sender respondsToSelector:@selector(requiresCapturedQuoteText)] &&
            [_sender requiresCapturedQuoteText] && !originalText) return nil;
        if (![self matches:scope]) return nil;
        NSMutableDictionary *task = [@{@"binding":[binding copy]} mutableCopy];
        // Reserve on disk BEFORE native effects. Entries are never evicted
        // just to make room; a storage failure cannot permit a duplicate send.
        if (![_tasks reserve:taskID binding:binding]) return nil;
        NSMutableDictionary *command = [binding mutableCopy];
        command[@"text"] = text;
        if (quote) {
            command[@"server_id"] = quoted;
            if (originalText) {
                NSMutableDictionary *capturedQuote = [originalText mutableCopy];
                [capturedQuote addEntriesFromDictionary:@{@"server_id":quoted, @"author":captured, @"conversation":chat}];
                command[@"captured_quote"] = [capturedQuote copy];
            }
            if (!origin) { command[@"origin_server_id"] = quoted; command[@"origin_sender_id"] = captured; }
        }
        NSDictionary *result = nil;
        @try { try { result = [_sender submit:[command copy]]; } catch (...) { result = nil; } }
        @catch (NSException *) { result = nil; }
        if (![scope isEqual:snapshot(_snapshot)]) return unknown();
        return [self evidence:result forTask:task];
    }
}
- (NSDictionary *)receipt:(NSDictionary *)request scope:(NSDictionary *)scope conversations:(NSSet *)chats {
    if (!NSThread.isMainThread) return nil;
    @synchronized (self) {
        if (![self matches:scope] || ![request[@"task_id"] isKindOfClass:NSString.class]) return nil;
        for (NSString *key in @[@"self_id", @"desktop_instance", @"login_session_id"])
            if (![request[key] isEqual:scope[key]]) return nil;
        NSMutableDictionary *task = [[_tasks task:[request[@"task_id"] lowercaseString]] mutableCopy];
        if (!task || ![chats containsObject:task[@"binding"][@"conversation_id"]]) return nil;
        NSDictionary *result = nil;
        @try { try { result = [_sender receipt:task[@"binding"]]; } catch (...) { result = nil; } }
        @catch (NSException *) { result = nil; }
        if (![scope isEqual:snapshot(_snapshot)]) return unknown();
        return [self evidence:result forTask:task];
    }
}
@end
