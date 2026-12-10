#import "history.h"
#include "../identifiers.h"
#include <charconv>

static uint64_t historyID(id value) {
    if (![value isKindOfClass:NSString.class]) return 0;
    NSData *bytes = [value dataUsingEncoding:NSASCIIStringEncoding];
    if (!bytes.length || bytes.length > 20 || ((const char *)bytes.bytes)[0] == '0') return 0;
    const char *first = (const char *)bytes.bytes, *last = first + bytes.length;
    uint64_t result = 0;
    auto parsed = std::from_chars(first, last, result);
    return parsed.ec == std::errc{} && parsed.ptr == last ? result : 0;
}
static BOOL historyInteger(id value, uint64_t minimum, uint64_t maximum) {
    return [value isKindOfClass:NSNumber.class] && CFGetTypeID((__bridge CFTypeRef)value) != CFBooleanGetTypeID() &&
        !CFNumberIsFloatType((__bridge CFNumberRef)value) && [value compare:@(minimum)] != NSOrderedAscending &&
        [value compare:@(maximum)] != NSOrderedDescending;
}

@implementation WEALCaptureHistory {
    NSDictionary *_scope, *_request, *_result;
    NSSet *_chats;
    BOOL (^_authorize)(void);
    WEALHistoryPageReader _reader;
    NSString *_token, *_state;
    NSMutableArray *_rows;
    NSMutableSet *_seen;
    NSUInteger _next, _bytes;
    NSTimeInterval _deadline;
}
- (instancetype)initWithScope:(NSDictionary *)scope conversations:(NSSet<NSString *> *)chats
    authorize:(BOOL (^)(void))authorize reader:(WEALHistoryPageReader)reader {
    if (!(self = [super init]) || !scope || !chats.count || !authorize || !reader) return nil;
    _scope = [scope copy]; _chats = [chats copy]; _authorize = [authorize copy]; _reader = [reader copy];
    return self;
}
- (void)close {
    _token = nil; _state = nil; _result = nil; _request = nil; _rows = nil; _seen = nil;
}
- (void)expire {
    if (_token && (NSProcessInfo.processInfo.systemUptime > _deadline || !_authorize())) [self close];
}
- (void)finish {
    NSMutableDictionary *result = [_scope mutableCopy];
    result[@"from_ms"] = _request[@"from_ms"]; result[@"to_ms"] = _request[@"to_ms"];
    // A page around a known message does not prove the absence of more rows.
    result[@"complete"] = @NO; result[@"rows"] = [_rows copy];
    _result = result; _state = @"ready";
}
- (void)advance {
    if (!_token || !_authorize()) { [self close]; return; }
    NSArray *chats = _request[@"conversation_ids"];
    if (_next == chats.count || _rows.count >= [_request[@"limit"] unsignedIntegerValue] || _bytes >= 170 * 1024) {
        [self finish]; return;
    }
    NSString *chat = chats[_next++], *token = _token;
    uint64_t anchor = historyID(_request[@"anchors"][chat]);
    __weak WEALCaptureHistory *weakSelf = self;
    BOOL accepted = _reader(_scope, chat, anchor, ^(id result, NSString *error) {
        WEALCaptureHistory *owner = weakSelf;
        if (!owner || ![owner->_token isEqual:token]) return;
        [owner expire];
        if (![owner->_token isEqual:token]) return;
        if (error || ![result isKindOfClass:NSDictionary.class] || ![result[@"conversation"] isEqual:chat] ||
            ![result[@"messages"] isKindOfClass:NSArray.class]) { owner->_state = @"failed"; return; }
        for (NSDictionary *message in result[@"messages"]) {
            if (![message[@"native_type"] isEqual:@1]) continue;
            uint64_t at = [message[@"created_at"] unsignedLongLongValue] * 1000ULL;
            if (at < [owner->_request[@"from_ms"] unsignedLongLongValue] || at >= [owner->_request[@"to_ms"] unsignedLongLongValue]) continue;
            NSString *sender = message[@"chat_user"], *server = message[@"server_id"], *body = message[@"content"];
            if (![message[@"conversation"] isEqual:chat] || !weal::person(weal::identifierBytes(sender)) ||
                !historyID(server) || ![body isKindOfClass:NSString.class]) { owner->_state = @"failed"; return; }
            if (weal::room(weal::identifierBytes(chat))) {
                NSString *prefix = [sender stringByAppendingString:@":\n"];
                if ([body hasPrefix:prefix]) body = [body substringFromIndex:prefix.length];
                else {
                    prefix = [sender stringByAppendingString:@":\r\n"];
                    if ([body hasPrefix:prefix]) body = [body substringFromIndex:prefix.length];
                }
            }
            if (![body stringByTrimmingCharactersInSet:NSCharacterSet.whitespaceAndNewlineCharacterSet].length ||
                [body lengthOfBytesUsingEncoding:NSUTF8StringEncoding] > 16384) continue;
            NSString *key = [chat stringByAppendingFormat:@":%@", server];
            if ([owner->_seen containsObject:key]) continue;
            NSDictionary *row = @{@"conversation_id":chat, @"sender_id":sender, @"server_id":server, @"time_ms":@(at), @"text":body};
            NSUInteger length = [NSJSONSerialization dataWithJSONObject:row options:0 error:nullptr].length;
            if (owner->_rows.count >= [owner->_request[@"limit"] unsignedIntegerValue] || length > 170 * 1024 - owner->_bytes) {
                [owner finish]; return;
            }
            [owner->_rows addObject:row]; [owner->_seen addObject:key]; owner->_bytes += length;
        }
        [owner advance];
    });
    if (!accepted && [_token isEqual:token]) _state = @"failed";
}
- (NSDictionary *)command:(NSString *)op arguments:(NSDictionary *)args {
    [self expire];
    if (!_authorize()) return nil;
    if ([op isEqual:@"history_begin"]) {
        if (_token) return nil;
        for (NSString *key in @[@"self_id", @"login_session_id", @"desktop_instance"])
            if (![args[key] isEqual:_scope[key]]) return nil;
        NSArray *chats = args[@"conversation_ids"];
        NSDictionary *anchors = args[@"anchors"];
        if (![chats isKindOfClass:NSArray.class] || !chats.count || chats.count > 32 ||
            ![anchors isKindOfClass:NSDictionary.class] || anchors.count != chats.count ||
            [NSSet setWithArray:chats].count != chats.count ||
            !historyInteger(args[@"from_ms"], 1, 9007199254740991ULL) ||
            !historyInteger(args[@"to_ms"], 1, 9007199254740991ULL) || !historyInteger(args[@"limit"], 1, 64)) return nil;
        uint64_t from = [args[@"from_ms"] unsignedLongLongValue], to = [args[@"to_ms"] unsignedLongLongValue];
        if (to <= from || to - from > 300000) return nil;
        for (id chat in chats) if (![_chats containsObject:chat] || !historyID(anchors[chat])) return nil;
        _token = NSUUID.UUID.UUIDString; _state = @"pending";
        _request = [args copy]; _rows = [NSMutableArray new]; _seen = [NSMutableSet new]; _next = 0; _bytes = 0;
        _deadline = NSProcessInfo.processInfo.systemUptime + 15;
        NSString *token = _token;
        [self advance];
        return @{@"history_id":token};
    }
    if (!_token || ![args[@"history_id"] isEqual:_token]) return nil;
    if ([op isEqual:@"history_cancel"]) { [self close]; return @{@"cancelled":@YES}; }
    if (![op isEqual:@"history_poll"]) return nil;
    NSMutableDictionary *answer = [@{@"history_id":_token, @"state":_state} mutableCopy];
    if (_result) answer[@"data"] = _result;
    if (![_state isEqual:@"pending"]) [self close];
    return answer;
}
@end

static BOOL historyIntervalCursor(id value, uint32_t from, uint32_t to) {
    if (![value isKindOfClass:NSDictionary.class] || [value count] != 3) return NO;
    return historyInteger(value[@"created_at"], from ?: 1, to - 1) && historyInteger(value[@"local_id"], 1, UINT32_MAX) &&
        ([value[@"sort_id"] isEqual:@"0"] || historyID(value[@"sort_id"]));
}

@implementation WEALCaptureHistoryInterval {
    NSDictionary *_scope, *_page;
    NSSet<NSString *> *_chats;
    BOOL (^_authorize)(void);
    WEALHistoryIntervalReader _reader;
    NSString *_token, *_state;
    NSTimeInterval _deadline;
}
- (instancetype)initWithScope:(NSDictionary *)scope conversations:(NSSet<NSString *> *)chats
    authorize:(BOOL (^)(void))authorize reader:(WEALHistoryIntervalReader)reader {
    if (!(self = [super init]) || !scope || !chats.count || !authorize || !reader) return nil;
    _scope = [scope copy]; _chats = [chats copy]; _authorize = [authorize copy]; _reader = [reader copy];
    return self;
}
- (void)close { _token = nil; _state = nil; _page = nil; }
- (void)expire {
    if (_token && (NSProcessInfo.processInfo.systemUptime >= _deadline || !_authorize())) [self close];
}
- (NSDictionary *)command:(NSString *)op arguments:(NSDictionary *)args {
    [self expire];
    if (!_authorize()) return nil;
    if ([op isEqual:@"interval_begin"]) {
        if (_token) return nil;
        for (NSString *key in _scope) if (![args[key] isEqual:_scope[key]]) return nil;
        NSString *chat = args[@"conversation_id"];
        if (!chat || ![_chats containsObject:chat] || !historyInteger(args[@"from_s"], 0, UINT32_MAX) ||
            !historyInteger(args[@"to_s"], 1, UINT32_MAX) || !historyInteger(args[@"limit"], 1, 64)) return nil;
        const uint32_t from = [args[@"from_s"] unsignedIntValue], to = [args[@"to_s"] unsignedIntValue];
        const uint32_t limit = [args[@"limit"] unsignedIntValue];
        NSDictionary *cursor = args[@"cursor"] == NSNull.null ? nil : args[@"cursor"];
        if (from >= to || (cursor && !historyIntervalCursor(cursor, from, to))) return nil;
        NSString *token = NSUUID.UUID.UUIDString;
        _token = token; _state = @"pending"; _deadline = NSProcessInfo.processInfo.systemUptime + 15;
        __weak WEALCaptureHistoryInterval *weakSelf = self;
        BOOL accepted = _reader(_scope, chat, from, to, limit, cursor, ^(id result, NSString *error) {
            WEALCaptureHistoryInterval *owner = weakSelf;
            if (!owner) return;
            [owner expire];
            if (![owner->_token isEqual:token] || ![owner->_state isEqual:@"pending"]) return;
            owner->_state = @"failed";
            if (error || ![result isKindOfClass:NSDictionary.class] || ![result[@"scope"] isEqual:owner->_scope] ||
                ![result[@"conversation"] isEqual:chat] || ![result[@"from_s"] isEqual:@(from)] ||
                ![result[@"to_s"] isEqual:@(to)] || ![result[@"complete"] isEqual:@NO] ||
                !historyInteger(result[@"native_count"], 0, limit)) return;
            NSArray *items = result[@"messages"];
            id next = result[@"next"];
            if (![items isKindOfClass:NSArray.class] || items.count > [result[@"native_count"] unsignedIntegerValue] ||
                (next != NSNull.null && (!historyIntervalCursor(next, from, to) || [next isEqual:cursor]))) return;
            for (id row in items)
                if (![row isKindOfClass:NSDictionary.class] || ![row[@"conversation"] isEqual:chat]) return;
            NSMutableDictionary *page = [owner->_scope mutableCopy];
            [page addEntriesFromDictionary:@{@"conversation_id":chat, @"from_s":@(from), @"to_s":@(to),
                @"limit":@(limit), @"items":items, @"native_count":result[@"native_count"], @"next":next, @"complete":@NO}];
            if (![NSJSONSerialization isValidJSONObject:page]) return;
            NSUInteger bytes = [NSJSONSerialization dataWithJSONObject:page options:0 error:nullptr].length;
            if (!bytes || bytes > 200 * 1024) return;
            owner->_page = [page copy]; owner->_state = @"ready";
        });
        if (!accepted) { [self close]; return nil; }
        return @{@"interval_id":token};
    }
    if (!_token || ![args[@"interval_id"] isEqual:_token]) return nil;
    if ([op isEqual:@"interval_cancel"]) { [self close]; return @{@"cancelled":@YES}; }
    if (![op isEqual:@"interval_poll"]) return nil;
    NSMutableDictionary *reply = [@{@"interval_id":_token, @"state":_state} mutableCopy];
    if (_page) reply[@"data"] = _page;
    if (![_state isEqual:@"pending"]) [self close];
    return reply;
}
@end
