#import <Foundation/Foundation.h>

#include "decoder.h"
#include "layout.h"
#include "../identifiers.h"
#import "text_quote.h"
#import "image_original.h"
#import "video_original.h"
#import "file_original.h"
#import "emoticon_original.h"
#import "voice_original.h"
#import "../quote-media.h"
#include "../sent-message.h"
#include <cstring>
#include <algorithm>
#include <limits>
#include <string>
#include <string_view>
#include <vector>
#include "../image-identities.h"
WEAL_EMIT_IMAGE_IDENTITIES();

namespace {
constexpr size_t kMaximumText = 65536;

template <class T> T field(const uint8_t *bytes, size_t offset) {
    T value;
    std::memcpy(&value, bytes + offset, sizeof(value));
    return value;
}

using weal::person;
using weal::room;

bool copyBytes(const weal_receive_request &request, uint64_t address, void *output, size_t length) {
    if (!address || !length || length > kMaximumText + 1 ||
        length - 1 > std::numeric_limits<uint64_t>::max() - address) return false;
    return request.read_bytes(request.read_context, address, output, length) == 1;
}

bool readField(const weal_receive_request &request, size_t offset, void *out, size_t length) {
    if (!request.message_address || offset > UINT64_MAX - request.message_address) return false;
    return copyBytes(request, request.message_address + offset, out, length);
}

NSString *stringFromBytes(const uint8_t *bytes, size_t length) {
    if (std::memchr(bytes, 0, length)) return nil;
    return [[NSString alloc] initWithBytes:bytes length:length encoding:NSUTF8StringEncoding];
}

// Apple libc++ alternate string layout in this exact arm64 image. Reference
// analysis and license are recorded in NOTICE.md. Reads use copied bytes only.
int readString(const weal_receive_request &request, size_t offset, size_t maximum, NSString **value) {
    uint8_t storage[24];
    if (!readField(request, offset, storage, sizeof(storage))) return WEAL_RECEIVE_UNREADABLE;
    if (!(storage[23] & 0x80)) {
        size_t length = storage[23];
        if (length > 22 || length > maximum || storage[length] != 0) return WEAL_RECEIVE_INVALID;
        *value = stringFromBytes(storage, length);
        return *value ? WEAL_RECEIVE_OK : WEAL_RECEIVE_INVALID;
    }
    uint64_t pointer = field<uint64_t>(storage, 0);
    uint64_t length = field<uint64_t>(storage, 8);
    uint64_t allocated = field<uint64_t>(storage, 16) & 0x7fffffffffffffffULL;
    if (length > maximum || length >= allocated || allocated > (1ULL << 31)) return WEAL_RECEIVE_INVALID;
    std::vector<uint8_t> bytes(static_cast<size_t>(length) + 1);
    if (!copyBytes(request, pointer, bytes.data(), bytes.size())) return WEAL_RECEIVE_UNREADABLE;
    if (bytes[length] != 0) return WEAL_RECEIVE_INVALID;
    *value = stringFromBytes(bytes.data(), static_cast<size_t>(length));
    return *value ? WEAL_RECEIVE_OK : WEAL_RECEIVE_INVALID;
}

struct IncomingHeader {
    const weal::receive::Layout *layout = nullptr;
    uint32_t type = 0, created = 0;
    uint64_t serverId = 0;
    NSString *from = nil, *to = nil;
    bool group = false;
};

int readHeader(const weal_receive_request &request, const char *conversation, IncomingHeader &header,
               weal_accept_chat accept = nullptr, void *context = nullptr, uint32_t mediaType = 0) {
    header.layout = weal::receive::findLayout(request.architecture, request.cpu_subtype, request.build, request.slice_sha256);
    if (!header.layout) return WEAL_RECEIVE_UNSUPPORTED;
    const auto &layout = *header.layout;
    if (!request.account || !person(request.account) || !request.read_bytes ||
        !request.image_base || request.image_base > UINT64_MAX - layout.vtable) return WEAL_RECEIVE_INVALID;
    if (conversation && !person(conversation) && !room(conversation)) return WEAL_RECEIVE_INVALID;
    if (request.receive_mode != 1) return WEAL_RECEIVE_IGNORED;
    uint64_t vtable;
    if (!readField(request, 0, &vtable, sizeof(vtable))) return WEAL_RECEIVE_UNREADABLE;
    if (vtable != request.image_base + layout.vtable) return WEAL_RECEIVE_INVALID;
    if (!readField(request, layout.type, &header.type, sizeof(header.type))) return WEAL_RECEIVE_UNREADABLE;
    if (mediaType ? header.type != mediaType : (header.type != 1 && header.type != 49)) return WEAL_RECEIVE_IGNORED;

    NSString *from, *to;
    int result = readString(request, layout.to, 127, &to);
    if (result != WEAL_RECEIVE_OK) return result;
    std::string_view account(request.account);
    if (to.UTF8String != account) return WEAL_RECEIVE_IGNORED;
    result = readString(request, layout.from, 127, &from);
    if (result != WEAL_RECEIVE_OK) return result;
    std::string_view fromId(from.UTF8String);
    if (conversation && fromId != conversation) return WEAL_RECEIVE_IGNORED;
    bool group = room(fromId);
    if (!group && !person(fromId)) return WEAL_RECEIVE_INVALID;
    if (fromId == account) return WEAL_RECEIVE_IGNORED;
    if (accept && accept(context, from.UTF8String) != 1) return WEAL_RECEIVE_IGNORED;
    if (!readField(request, layout.serverId, &header.serverId, sizeof(header.serverId)) ||
        !readField(request, layout.created, &header.created, sizeof(header.created))) return WEAL_RECEIVE_UNREADABLE;
    if (!header.serverId || !header.created || !request.now_seconds) return WEAL_RECEIVE_INVALID;
    header.from = from;
    header.to = to;
    header.group = group;
    return WEAL_RECEIVE_OK;
}

NSMutableDictionary *eventHeader(const weal_receive_request &request, const IncomingHeader &header, NSString *sender) {
    NSMutableDictionary *payload = [@{
        @"self_id": @(request.account), @"user_id": sender, @"sender": @{@"user_id": sender},
        @"message_type": header.group ? @"group" : @"private", @"target_id": header.from,
        @"message_id": @(std::to_string(header.serverId).c_str()), @"time": @(header.created),
        @"from_wxid": header.from, @"to_wxid": header.to, @"sender_wxid": sender
    } mutableCopy];
    if (header.group) payload[@"group_id"] = header.from;
    return payload;
}

// A group author's ID is the prefix of the content string. For a historical
// lookup the body can be large or inline; stop at the first header newline.
int readOriginalGroupSender(const weal_receive_request &request, size_t offset, NSString **sender) {
    uint8_t tag;
    if (!readField(request, offset + 23, &tag, sizeof(tag))) return WEAL_RECEIVE_UNREADABLE;
    uint64_t address = request.message_address + offset;
    uint64_t length = tag;
    if (tag & 0x80) {
        uint8_t storage[24];
        if (!readField(request, offset, storage, sizeof(storage))) return WEAL_RECEIVE_UNREADABLE;
        address = field<uint64_t>(storage, 0);
        length = field<uint64_t>(storage, 8);
        uint64_t allocated = field<uint64_t>(storage, 16) & 0x7fffffffffffffffULL;
        if (storage[23] != tag || length > kMaximumText || length >= allocated || allocated > (1ULL << 31))
            return WEAL_RECEIVE_INVALID;
    } else if (length > 22) return WEAL_RECEIVE_INVALID;
    if (!address || length < 3 || address > UINT64_MAX - length) return WEAL_RECEIVE_INVALID;
    char author[127];
    size_t size = 0;
    while (size < length) {
        char c;
        if (!copyBytes(request, address + size, &c, 1)) return WEAL_RECEIVE_UNREADABLE;
        if (c == ':') break;
        if (size == sizeof(author) || !weal::asciiId({&c, 1})) return WEAL_RECEIVE_INVALID;
        author[size++] = c;
    }
    std::string_view id(author, size);
    if (!person(id) || size + 1 >= length) return WEAL_RECEIVE_INVALID;
    size_t pos = size + 1;
    char newline;
    if (!copyBytes(request, address + pos, &newline, 1)) return WEAL_RECEIVE_UNREADABLE;
    if (newline == '\r') {
        if (++pos >= length) return WEAL_RECEIVE_INVALID;
        if (!copyBytes(request, address + pos, &newline, 1)) return WEAL_RECEIVE_UNREADABLE;
    }
    if (newline != '\n') return WEAL_RECEIVE_INVALID;
    if (id == request.account) return WEAL_RECEIVE_IGNORED;
    *sender = [[NSString alloc] initWithBytes:author length:size encoding:NSASCIIStringEncoding];
    return WEAL_RECEIVE_OK;
}

int originalHeader(const weal_receive_request &request, const char *conversation, uint64_t expected, NSData **event) {
    if (!conversation || !expected) return WEAL_RECEIVE_INVALID;
    IncomingHeader header;
    int result = readHeader(request, conversation, header);
    if (result != WEAL_RECEIVE_OK) return result;
    if (header.serverId != expected ||
        (header.created > request.now_seconds && header.created - request.now_seconds > 10))
        return WEAL_RECEIVE_IGNORED;
    NSString *sender = header.from;
    if (header.group) {
        result = readOriginalGroupSender(request, header.layout->content, &sender);
        if (result != WEAL_RECEIVE_OK) return result;
    }
    NSMutableDictionary *payload = eventHeader(request, header, sender);
    payload[@"post_type"] = @"message";
    *event = [NSJSONSerialization dataWithJSONObject:payload options:0 error:nullptr];
    return *event ? WEAL_RECEIVE_OK : WEAL_RECEIVE_INTERNAL;
}

int decode(const weal_receive_request &request, const char *conversation, NSData **event,
           weal_accept_chat accept = nullptr, void *context = nullptr,
           bool nativeExtras = false, bool retainOriginal = false) {
    IncomingHeader header;
    int result = readHeader(request, conversation, header, accept, context);
    if (result != WEAL_RECEIVE_OK) return result;
    uint64_t age = request.now_seconds >= header.created ? request.now_seconds - header.created : header.created - request.now_seconds;
    if (age > 10) return WEAL_RECEIVE_IGNORED;
    NSString *content;
    result = readString(request, header.layout->content, kMaximumText, &content);
    if (result != WEAL_RECEIVE_OK) return result;
    NSString *sender = header.from;
    NSString *body = content;
    if (header.group) {
        // The outer member ID is at most 127 ASCII characters, followed by LF or CRLF after the colon.
        NSRange header = NSMakeRange(0, MIN(content.length, (NSUInteger)128));
        NSRange colon = [content rangeOfString:@":" options:NSLiteralSearch range:header];
        if (colon.location == NSNotFound || colon.location == 0) return WEAL_RECEIVE_INVALID;
        NSUInteger newline = NSMaxRange(colon);
        if (newline < content.length && [content characterAtIndex:newline] == '\r') ++newline;
        if (newline == content.length || [content characterAtIndex:newline] != '\n') return WEAL_RECEIVE_INVALID;
        sender = [content substringToIndex:colon.location];
        if (!person(sender.UTF8String)) return WEAL_RECEIVE_INVALID;
        if (std::string_view(request.account) == sender.UTF8String) return WEAL_RECEIVE_IGNORED;
        body = [content substringFromIndex:newline + 1];
    }
    NSString *messageId = @(std::to_string(header.serverId).c_str());
    NSDictionary *part;
    if (header.type == 49) {
        part = wealVisibleCardSegment(body, messageId);
        if (!part) return WEAL_RECEIVE_IGNORED;
    } else {
        if (!body.length || content.length > 16000 ||
            ![body stringByTrimmingCharactersInSet:NSCharacterSet.whitespaceAndNewlineCharacterSet].length) return WEAL_RECEIVE_INVALID;
        part = @{@"type": @"text", @"data": @{@"text": content}};
    }
    // Keep the original group envelope. The established receiver removes it
    // exactly once, including when the user's own body begins with an ID line.
    NSMutableDictionary *payload = eventHeader(request, header, sender);
    payload[@"message"] = @[part];
    BOOL quoteCard = [part[@"type"] isEqual:@"weal_text_quote"] || [part[@"type"] isEqual:@"weal_card_quote"];
    if (nativeExtras && quoteCard) {
        // The network object may precede subtype finalization. The validated outer AppMsg is 49/57.
        payload[@"native_type"] = @49;
        payload[@"native_subtype"] = @57;
    }
    if (nativeExtras && header.group) {
        // The pinned constructors copy the source into its own field before
        // finalization. This is separate from content and nested quoted XML.
        NSString *source = nil;
        result = readString(request, header.layout->source, 32768, &source);
        if (result != WEAL_RECEIVE_OK) return result;
        NSString *mentions = wealMentionSource(source);
        if (mentions) payload[@"msgsource"] = mentions;
    }
    if (retainOriginal && ![part[@"type"] isEqual:@"weal_file_card"]) {
        NSMutableDictionary *original = [@{@"type":header.type == 49 ? @"49" : @"1", @"text":body} mutableCopy];
        if (quoteCard && !header.group) original[@"app_subtype"] = @57;
        payload[@"weal_native_original"] = original;
    }
    *event = [NSJSONSerialization dataWithJSONObject:payload options:0 error:NULL];
    return *event ? WEAL_RECEIVE_OK : WEAL_RECEIVE_INTERNAL;
}
template <class Operation>
int decodeOutput(const weal_receive_request *request, char *output, size_t capacity, size_t *outputLength,
                 Operation operation) {
    if (output && capacity) output[0] = 0;
    if (!outputLength) return WEAL_RECEIVE_INVALID;
    *outputLength = 0;
    if (!request || request->abi_version != 1 || request->struct_size != sizeof(*request) ||
        !output || !capacity) return WEAL_RECEIVE_INVALID;
    @autoreleasepool {
        try {
            @try {
                NSData *event = nil;
                int result = operation(*request, &event);
                if (result != WEAL_RECEIVE_OK) return result;
                *outputLength = event.length;
                if (event.length >= capacity) return WEAL_RECEIVE_BUFFER_SMALL;
                std::memcpy(output, event.bytes, event.length);
                output[event.length] = 0;
                return WEAL_RECEIVE_OK;
            } @catch (NSException *exception) { return WEAL_RECEIVE_INTERNAL; }
        } catch (...) { return WEAL_RECEIVE_INTERNAL; }
    }
}

int sentRecord(const weal_receive_request &request, weal_accept_chat accept, void *context, NSData **event, bool allTypes) {
    if (!request.build || std::strcmp(request.build, "270645")) return WEAL_RECEIVE_UNSUPPORTED;
    const auto *layout = weal::receive::findLayout(request.architecture, request.cpu_subtype, request.build, request.slice_sha256);
    if (!layout) return WEAL_RECEIVE_UNSUPPORTED;
    if (!accept || !request.account || !person(request.account) || !request.read_bytes || !request.image_base ||
        request.image_base > UINT64_MAX - layout->vtable) return WEAL_RECEIVE_INVALID;
    if (request.receive_mode != 1 && request.receive_mode != 2) return WEAL_RECEIVE_IGNORED;
    if (allTypes && request.receive_mode != 1) return WEAL_RECEIVE_IGNORED;
    uint64_t vtable = 0;
    uint32_t type = 0;
    if (!readField(request, 0, &vtable, sizeof(vtable)) || !readField(request, layout->type, &type, sizeof(type)))
        return WEAL_RECEIVE_UNREADABLE;
    if (vtable != request.image_base + layout->vtable) return WEAL_RECEIVE_INVALID;
    if (allTypes ? !weal::sentMessageType(type) : type != 1) return WEAL_RECEIVE_IGNORED;
    NSString *from = nil, *to = nil, *author = nil;
    int status = readString(request, layout->from, 127, &from);
    if (status != WEAL_RECEIVE_OK) return status;
    status = readString(request, layout->to, 127, &to);
    if (status != WEAL_RECEIVE_OK) return status;
    status = readString(request, 0x48, 127, &author);
    if (status != WEAL_RECEIVE_OK) return status;
    NSString *account = @(request.account), *chat = nil;
    BOOL groupEcho = NO;
    if (![author isEqual:account]) return WEAL_RECEIVE_IGNORED;
    if ([from isEqual:account] && ![to isEqual:account] && (person(to.UTF8String) || room(to.UTF8String))) chat = to;
    else if (room(from.UTF8String) && [to isEqual:account]) { chat = from; groupEcho = YES; }
    if (!chat || accept(context, chat.UTF8String) != 1) return WEAL_RECEIVE_IGNORED;
    if (request.receive_mode == 2) {
        uint32_t state = 0;
        if (!readField(request, 0x100, &state, sizeof(state))) return WEAL_RECEIVE_UNREADABLE;
        if (state != 2) return WEAL_RECEIVE_IGNORED;
    }
    uint64_t server = 0;
    uint32_t created = 0;
    if (!readField(request, layout->serverId, &server, sizeof(server)) ||
        !readField(request, layout->created, &created, sizeof(created))) return WEAL_RECEIVE_UNREADABLE;
    if (!server || !created || !request.now_seconds) return WEAL_RECEIVE_INVALID;
    uint64_t age = request.now_seconds >= created ? request.now_seconds - created : created - request.now_seconds;
    if (age > 10) return WEAL_RECEIVE_IGNORED;
    NSString *body = @"";
    if (type == 1 || type == 49 || type == 10000) {
        status = readString(request, layout->content, 16384 + 130, &body);
        if (status != WEAL_RECEIVE_OK) return status;
        if (groupEcho) {
            NSString *prefix = [account stringByAppendingString:@":\n"];
            if (![body hasPrefix:prefix]) prefix = [account stringByAppendingString:@":\r\n"];
            if (![body hasPrefix:prefix]) return WEAL_RECEIVE_IGNORED;
            body = [body substringFromIndex:prefix.length];
        }
        if (type == 49) {
            NSDictionary *data = wealVisibleCardSegment(body, @(std::to_string(server).c_str()))[@"data"];
            body = data[@"text"] ?: data[@"title"] ?: @"";
        } else if (type == 10000 && [body containsString:@"<"]) {
            // Preserve plain notices only; structured system XML is opaque.
            body = @"";
        }
    }
    if ([body lengthOfBytesUsingEncoding:NSUTF8StringEncoding] > 16384 ||
        (type == 1 && ![body stringByTrimmingCharactersInSet:NSCharacterSet.whitespaceAndNewlineCharacterSet].length))
        return WEAL_RECEIVE_INVALID;
    NSMutableDictionary *record = [@{@"post_type":allTypes ? @"weal_sent_message" : @"weal_sent_text", @"self_id":account,
        @"sender_id":account, @"conversation_id":chat, @"server_id":@(std::to_string(server).c_str()),
        @"time_ms":@(uint64_t(created) * 1000), @"text":body} mutableCopy];
    if (allTypes) record[@"native_type"] = @(type);
    *event = [NSJSONSerialization dataWithJSONObject:record options:0 error:nullptr];
    return *event ? WEAL_RECEIVE_OK : WEAL_RECEIVE_INTERNAL;
}

int readMediaBody(const weal_receive_request &request, const IncomingHeader &header, NSString **author, NSString **body) {
    uint64_t age = request.now_seconds >= header.created ? request.now_seconds - header.created : header.created - request.now_seconds;
    if (age > 10) return WEAL_RECEIVE_IGNORED;
    NSString *content = nil, *sender = header.from;
    int result = readString(request, header.layout->content, kMaximumText, &content);
    if (result != WEAL_RECEIVE_OK) return result;
    if (header.group) {
        NSRange colon = [content rangeOfString:@":" options:NSLiteralSearch range:NSMakeRange(0, MIN(content.length, NSUInteger{128}))];
        if (colon.location == NSNotFound || !colon.location) return WEAL_RECEIVE_INVALID;
        NSUInteger newline = NSMaxRange(colon);
        if (newline < content.length && [content characterAtIndex:newline] == '\r') ++newline;
        if (newline >= content.length || [content characterAtIndex:newline] != '\n') return WEAL_RECEIVE_INVALID;
        sender = [content substringToIndex:colon.location];
        if (!person(sender.UTF8String)) return WEAL_RECEIVE_INVALID;
        if (std::string_view(request.account) == sender.UTF8String) return WEAL_RECEIVE_IGNORED;
        content = [content substringFromIndex:newline + 1];
    }
    *author = sender;
    *body = content;
    return WEAL_RECEIVE_OK;
}

int mediaOriginal(const weal_receive_request &request, weal_accept_chat accept, void *context, uint32_t type,
                  NSData **event, const char *authorizedFileName = nullptr) {
    if (!accept) return WEAL_RECEIVE_INVALID;
    // Media is reviewed separately from text. Both recent builds cover the
    // direct C2C subset and direct public-emoticon fields, each with its own
    // downstream transport. This does not enable encrypted cache formats.
    if (!request.build) return WEAL_RECEIVE_UNSUPPORTED;
    bool recentMedia = !std::strcmp(request.build, "270604") || !std::strcmp(request.build, "270645");
    if (!recentMedia && std::strcmp(request.build, "270390")) return WEAL_RECEIVE_UNSUPPORTED;
    if ((type == 43 || type == 47 || type == 49) && !recentMedia) return WEAL_RECEIVE_UNSUPPORTED;
    IncomingHeader header;
    int result = readHeader(request, nullptr, header, accept, context, type);
    if (result != WEAL_RECEIVE_OK) return result;
    NSString *sender, *content;
    result = readMediaBody(request, header, &sender, &content);
    if (result != WEAL_RECEIVE_OK) return result;
    NSDictionary *fields = type == 49 ? wealFileOriginalFields(content) : type == 47 ?
        wealEmoticonOriginalFields(content, !std::strcmp(request.build, "270645")) :
        (type == 43 ? wealVideoOriginalFields(content) : wealImageOriginalFields(content));
    if (!fields) return WEAL_RECEIVE_IGNORED;
    NSMutableDictionary *payload = eventHeader(request, header, sender);
    payload[@"native_type"] = @(type);
    if (type == 49) {
        // Capture precedes native finalization, so subtype comes from the
        // direct XML type, not a possibly uninitialized Message +0x10 field.
        payload[@"native_subtype"] = @6;
        payload[@"file_name"] = fields[@"file_name"];
        if (authorizedFileName) {
            if (![fields[@"file_name"] isEqual:@(authorizedFileName)]) return WEAL_RECEIVE_IGNORED;
            payload[@"weal_native_original"] = @{@"type":@"49", @"media_kind":@"file", @"text":content,
                @"server_id":payload[@"message_id"], @"author":sender, @"conversation":header.from,
                @"file_name":fields[@"file_name"]};
        }
    }
    payload[@"weal_native_attachment"] = fields;
    *event = [NSJSONSerialization dataWithJSONObject:payload options:0 error:nullptr];
    return *event ? WEAL_RECEIVE_OK : WEAL_RECEIVE_INTERNAL;
}
int appEmoticonOriginal(const weal_receive_request &request, weal_accept_chat accept, void *context, NSData **event) {
    if (!accept) return WEAL_RECEIVE_INVALID;
    if (!request.build || std::strcmp(request.build, "270645")) return WEAL_RECEIVE_UNSUPPORTED;
    IncomingHeader header;
    int result = readHeader(request, nullptr, header, accept, context, 49);
    if (result != WEAL_RECEIVE_OK) return result;
    NSString *sender, *content;
    result = readMediaBody(request, header, &sender, &content);
    if (result != WEAL_RECEIVE_OK) return result;
    NSDictionary *fields = wealAppEmoticonOriginalFields(content);
    if (!fields) return WEAL_RECEIVE_IGNORED;
    NSMutableDictionary *payload = eventHeader(request, header, sender);
    payload[@"native_type"] = @49;
    payload[@"native_subtype"] = @8;
    payload[@"weal_native_attachment"] = fields;
    *event = [NSJSONSerialization dataWithJSONObject:payload options:0 error:nullptr];
    return *event ? WEAL_RECEIVE_OK : WEAL_RECEIVE_INTERNAL;
}
int quoteReference(const weal_receive_request &request, weal_accept_chat accept, void *context,
                   uint32_t type, NSData **event) {
    if (!accept || !wealQuoteMediaKind(type)) return WEAL_RECEIVE_INVALID;
    if (!request.build || std::strcmp(request.build, "270645")) return WEAL_RECEIVE_UNSUPPORTED;
    IncomingHeader header;
    int result = readHeader(request, nullptr, header, accept, context, type);
    if (result != WEAL_RECEIVE_OK) return result;
    uint64_t age = request.now_seconds >= header.created ? request.now_seconds - header.created : header.created - request.now_seconds;
    if (age > 10) return WEAL_RECEIVE_IGNORED;
    NSString *sender = header.from, *content = nil, *source = nil;
    if (header.group) {
        result = readOriginalGroupSender(request, header.layout->content, &sender);
        if (result != WEAL_RECEIVE_OK) return result;
    }
    result = readString(request, header.layout->content, 65536, &content);
    if (result != WEAL_RECEIVE_OK) return result;
    if (header.group) {
        NSUInteger offset = sender.length + 1;
        if ([content characterAtIndex:offset] == '\r') ++offset;
        content = [content substringFromIndex:offset + 1];
    }
    NSString *chatUser = nil;
    // 270645 constructs Message+48 before the capture call. Info+40,
    // serialized as chatusr, uses this sender in private chats as well.
    result = readString(request, 0x48, 127, &chatUser);
    if (result != WEAL_RECEIVE_OK) return result;
    if (![chatUser isEqual:sender]) return WEAL_RECEIVE_IGNORED;
    result = readString(request, header.layout->source, 32768, &source);
    if (result != WEAL_RECEIVE_OK) return result;
    if (!content.length) return WEAL_RECEIVE_IGNORED;
    NSDictionary *reference = @{@"type":@(std::to_string(type).c_str()), @"media_kind":wealQuoteMediaKind(type),
        @"server_id":@(std::to_string(header.serverId).c_str()), @"author":sender, @"conversation":header.from,
        @"text":content, @"source_xml":source, @"created_at":@(header.created),
        @"from_user":header.from, @"chat_user":chatUser};
    *event = [NSJSONSerialization dataWithJSONObject:reference options:0 error:nullptr];
    return *event ? WEAL_RECEIVE_OK : WEAL_RECEIVE_INTERNAL;
}

int voiceOriginal(const weal_receive_request &request, weal_accept_chat accept, void *context, NSData **event, NSData **audio) {
    if (!accept) return WEAL_RECEIVE_INVALID;
    if (!request.build || (std::strcmp(request.build, "270604") && std::strcmp(request.build, "270645") &&
        std::strcmp(request.build, "270688")))
        return WEAL_RECEIVE_UNSUPPORTED;
    IncomingHeader header;
    int result = readHeader(request, nullptr, header, accept, context, 34);
    if (result != WEAL_RECEIVE_OK) return result;
    uint64_t age = request.now_seconds >= header.created ? request.now_seconds - header.created : header.created - request.now_seconds;
    if (age > 10) return WEAL_RECEIVE_IGNORED;
    NSString *content = nil, *sender = header.from;
    result = readString(request, header.layout->content, 16384, &content);
    if (result != WEAL_RECEIVE_OK) return result;
    if (header.group) {
        NSRange colon = [content rangeOfString:@":" options:NSLiteralSearch range:NSMakeRange(0, MIN(content.length, NSUInteger{128}))];
        if (colon.location == NSNotFound || !colon.location) return WEAL_RECEIVE_INVALID;
        NSUInteger newline = NSMaxRange(colon);
        if (newline < content.length && [content characterAtIndex:newline] == '\r') ++newline;
        if (newline >= content.length || [content characterAtIndex:newline] != '\n') return WEAL_RECEIVE_INVALID;
        sender = [content substringToIndex:colon.location];
        if (!person(sender.UTF8String)) return WEAL_RECEIVE_INVALID;
        if (std::string_view(request.account) == sender.UTF8String) return WEAL_RECEIVE_IGNORED;
        content = [content substringFromIndex:newline + 1];
    }
    // The three exact constructors copy the network byte buffer into +78 and
    // set +108=1 on the type-34 branch before the existing finalizer callsite.
    // 270688 independently confirms this at 41f47dc..41f49b0, before 41f49bc.
    uint32_t present = 0;
    uint8_t storage[24];
    if (!readField(request, 0x108, &present, sizeof(present))) return WEAL_RECEIVE_UNREADABLE;
    if (present != 1) return WEAL_RECEIVE_IGNORED;
    if (!readField(request, 0x78, storage, sizeof(storage))) return WEAL_RECEIVE_UNREADABLE;
    uint64_t address = request.message_address + 0x78, length = storage[23], allocated = 23;
    if (storage[23] & 0x80) {
        address = field<uint64_t>(storage, 0); length = field<uint64_t>(storage, 8);
        allocated = field<uint64_t>(storage, 16) & 0x7fffffffffffffffULL;
    }
    if (!length || length > 262144 || length >= allocated || allocated > (1ULL << 31) ||
        !address || length > UINT64_MAX - address) return WEAL_RECEIVE_INVALID;
    NSMutableData *owned = [NSMutableData dataWithLength:static_cast<NSUInteger>(length) + 1];
    auto *bytes = static_cast<uint8_t *>(owned.mutableBytes);
    for (size_t offset = 0; offset <= length;) {
        size_t count = std::min<size_t>(65536, static_cast<size_t>(length) + 1 - offset);
        if (!copyBytes(request, address + offset, bytes + offset, count)) return WEAL_RECEIVE_UNREADABLE;
        offset += count;
    }
    if (bytes[length]) return WEAL_RECEIVE_INVALID;
    owned.length = static_cast<NSUInteger>(length);
    NSDictionary *fields = weal::voice::metadata(content, owned);
    if (!fields) return WEAL_RECEIVE_IGNORED;
    NSMutableDictionary *payload = eventHeader(request, header, sender);
    payload[@"native_type"] = @34; payload[@"weal_native_voice"] = fields;
    *event = [NSJSONSerialization dataWithJSONObject:payload options:0 error:nullptr];
    *audio = [owned copy];
    return *event ? WEAL_RECEIVE_OK : WEAL_RECEIVE_INTERNAL;
}
}  // namespace

extern "C" int weal_mac_receive_voice_original_matching(const weal_receive_request *request, weal_accept_chat accept,
    void *context, char *output, size_t capacity, size_t *outputLength,
    uint8_t *audio, size_t audioCapacity, size_t *audioLength) {
    if (outputLength) *outputLength = 0;
    if (audioLength) *audioLength = 0;
    if (output && capacity) output[0] = 0;
    if (!request || request->abi_version != 1 || request->struct_size != sizeof(*request) ||
        !output || !capacity || !outputLength || !audio || !audioCapacity || !audioLength) return WEAL_RECEIVE_INVALID;
    @autoreleasepool { try { @try {
        NSData *header = nil, *payload = nil;
        int result = voiceOriginal(*request, accept, context, &header, &payload);
        if (result != WEAL_RECEIVE_OK) return result;
        *outputLength = header.length; *audioLength = payload.length;
        if (header.length >= capacity || payload.length > audioCapacity) return WEAL_RECEIVE_BUFFER_SMALL;
        std::memcpy(output, header.bytes, header.length); output[header.length] = 0;
        std::memcpy(audio, payload.bytes, payload.length);
        return WEAL_RECEIVE_OK;
    } @catch (NSException *) { return WEAL_RECEIVE_INTERNAL; }
    } catch (...) { return WEAL_RECEIVE_INTERNAL; } }
}

extern "C" int weal_mac_receive_quote_reference_matching(const weal_receive_request *request, weal_accept_chat accept,
    void *context, uint32_t type, char *output, size_t capacity, size_t *outputLength) {
    return decodeOutput(request, output, capacity, outputLength, [=](const auto &input, NSData **event) {
        return quoteReference(input, accept, context, type, event);
    });
}

extern "C" const char *weal_mac_receive_profile(void) {
    return weal::receive::layouts[0].metadata;
}

extern "C" const char *weal_mac_receive_profile_for_image(const char *architecture, uint32_t subtype,
                                                          const char *build, const char *hash) {
    const auto *layout = weal::receive::findLayout(architecture, subtype, build, hash);
    return layout ? layout->metadata : nullptr;
}

extern "C" int weal_mac_receive_decode(const weal_receive_request *request, char *output,
                                       size_t capacity, size_t *outputLength) {
    return decodeOutput(request, output, capacity, outputLength, [](const auto &input, NSData **event) {
        return decode(input, nullptr, event);
    });
}

extern "C" int weal_mac_receive_decode_chat(const weal_receive_request *request, const char *conversation,
                                            char *output, size_t capacity, size_t *outputLength) {
    // A missing selection cannot invoke the legacy unscoped entry point.
    return decodeOutput(request, output, capacity, outputLength, [conversation](const auto &input, NSData **event) {
        return decode(input, conversation ? conversation : "", event);
    });
}

extern "C" int weal_mac_receive_decode_matching(const weal_receive_request *request, weal_accept_chat accept,
                                                void *context, char *output, size_t capacity, size_t *outputLength) {
    return decodeOutput(request, output, capacity, outputLength, [accept, context](const auto &input, NSData **event) -> int {
        if (!accept) return WEAL_RECEIVE_INVALID;
        return decode(input, nullptr, event, accept, context);
    });
}

extern "C" int weal_mac_receive_sent_text_matching(const weal_receive_request *request, weal_accept_chat accept,
    void *context, char *output, size_t capacity, size_t *outputLength) {
    return decodeOutput(request, output, capacity, outputLength, [=](const auto &input, NSData **event) {
        return sentRecord(input, accept, context, event, false);
    });
}

extern "C" int weal_mac_receive_sent_message_matching(const weal_receive_request *request, weal_accept_chat accept,
    void *context, char *output, size_t capacity, size_t *outputLength) {
    return decodeOutput(request, output, capacity, outputLength, [=](const auto &input, NSData **event) {
        return sentRecord(input, accept, context, event, true);
    });
}

extern "C" int weal_mac_receive_capture_matching(const weal_receive_request *request, weal_accept_chat accept,
    void *context, int retainOriginal, char *output, size_t capacity, size_t *outputLength) {
    return decodeOutput(request, output, capacity, outputLength,
        [accept, context, retainOriginal](const auto &input, NSData **event) -> int {
            if (!accept || (retainOriginal != 0 && retainOriginal != 1)) return WEAL_RECEIVE_INVALID;
            return decode(input, nullptr, event, accept, context, true, retainOriginal == 1);
        });
}

extern "C" int weal_mac_receive_original_header(const weal_receive_request *request, const char *conversation,
                                                uint64_t serverId, char *output, size_t capacity, size_t *outputLength) {
    return decodeOutput(request, output, capacity, outputLength, [conversation, serverId](const auto &input, NSData **event) {
        return originalHeader(input, conversation, serverId, event);
    });
}

extern "C" int weal_mac_receive_image_original_matching(const weal_receive_request *request, weal_accept_chat accept,
    void *context, char *output, size_t capacity, size_t *outputLength) {
    return decodeOutput(request, output, capacity, outputLength, [accept, context](const auto &input, NSData **event) {
        return mediaOriginal(input, accept, context, 3, event);
    });
}

extern "C" int weal_mac_receive_video_original_matching(const weal_receive_request *request, weal_accept_chat accept,
    void *context, char *output, size_t capacity, size_t *outputLength) {
    return decodeOutput(request, output, capacity, outputLength, [accept, context](const auto &input, NSData **event) {
        return mediaOriginal(input, accept, context, 43, event);
    });
}

extern "C" int weal_mac_receive_file_original_matching(const weal_receive_request *request, weal_accept_chat accept,
    void *context, char *output, size_t capacity, size_t *outputLength) {
    return decodeOutput(request, output, capacity, outputLength, [accept, context](const auto &input, NSData **event) {
        return mediaOriginal(input, accept, context, 49, event);
    });
}

extern "C" int weal_mac_receive_capture_file_matching(const weal_receive_request *request, weal_accept_chat accept,
    void *context, const char *authorizedFileName, char *output, size_t capacity, size_t *outputLength) {
    return decodeOutput(request, output, capacity, outputLength, [=](const auto &input, NSData **event) {
        return mediaOriginal(input, accept, context, 49, event, authorizedFileName);
    });
}

extern "C" int weal_mac_receive_emoticon_original_matching(const weal_receive_request *request, weal_accept_chat accept,
    void *context, char *output, size_t capacity, size_t *outputLength) {
    return decodeOutput(request, output, capacity, outputLength, [accept, context](const auto &input, NSData **event) {
        return mediaOriginal(input, accept, context, 47, event);
    });
}

extern "C" int weal_mac_receive_app_emoticon_original_matching(const weal_receive_request *request, weal_accept_chat accept,
    void *context, char *output, size_t capacity, size_t *outputLength) {
    return decodeOutput(request, output, capacity, outputLength, [accept, context](const auto &input, NSData **event) {
        return appEmoticonOriginal(input, accept, context, event);
    });
}
