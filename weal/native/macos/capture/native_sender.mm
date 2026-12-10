#import "native_sender.h"
#import "login_lifecycle.h"
#import "network_capture.h"
#import "task_ledger.h"
#import "native_message_store.h"
#import "../quote-media.h"
#import "../session/message-id.h"
#include "native_send_layout.h"
#include "native_send_profile.h"
#include "../identifiers.h"
#include <CommonCrypto/CommonDigest.h>
#include <atomic>
#include <cstdlib>
#include <map>
#include <memory>
#include <mutex>
#include <new>
#include <typeinfo>
#include <vector>

namespace {
#if defined(__arm64__)
using namespace weal::outbound270390;
std::atomic<uintptr_t> preparedBase{0};
std::atomic<const weal::outbound::Profile *> preparedProfile{nullptr};
template<class T> bool read(uintptr_t address, T &value) {
    return address && wealReadOwnCaptureBytes(nullptr, address, &value, sizeof(value));
}
bool table(uintptr_t object, uintptr_t base, uintptr_t rva) {
    uintptr_t actual = 0; return read(object, actual) && actual == base + rva;
}
NSString *nativeString(uintptr_t address) {
    std::array<uint8_t, 24> bytes{};
    if (!read(address, bytes)) return nil;
    uint64_t count = bytes[23], capacity = 23;
    if (bytes[23] & 128) {
        std::memcpy(&address, bytes.data(), 8); std::memcpy(&count, bytes.data() + 8, 8);
        std::memcpy(&capacity, bytes.data() + 16, 8); capacity &= 0x7fffffffffffffffULL;
    }
    if (!address || count >= capacity || count > 128) return nil;
    std::array<char, 129> value{};
    if (!wealReadOwnCaptureBytes(nullptr, address, value.data(), count + 1) || value[count]) return nil;
    return [[NSString alloc] initWithBytes:value.data() length:count encoding:NSUTF8StringEncoding];
}
NSString *pointedString(uintptr_t object, size_t offset) {
    uintptr_t string = 0; return read(object + offset, string) ? nativeString(string) : nil;
}
std::string utf8(NSString *value) {
    NSData *bytes = [value dataUsingEncoding:NSUTF8StringEncoding allowLossyConversion:NO];
    return bytes ? std::string(static_cast<const char *>(bytes.bytes), bytes.length) : std::string();
}
NSString *decimal(uint64_t value) { return @(std::to_string(value).c_str()); }
NSString *xmlText(NSString *value) {
    if (![value isKindOfClass:NSString.class]) return nil;
    // XML 1.0 controls are not representable even as character references.
    for (NSUInteger i = 0; i < value.length; ++i) {
        unichar c = [value characterAtIndex:i];
        if ((c < 32 && c != 9 && c != 10 && c != 13) || c == 0xfffe || c == 0xffff) return nil;
    }
    return [[[[value stringByReplacingOccurrencesOfString:@"&" withString:@"&amp;"]
        stringByReplacingOccurrencesOfString:@"<" withString:@"&lt;"] stringByReplacingOccurrencesOfString:@">" withString:@"&gt;"]
        stringByReplacingOccurrencesOfString:@"\r" withString:@"&#13;"];
}
NSString *quoteXML(NSDictionary *command) {
    NSDictionary *original = command[@"captured_quote"];
    if (![original isKindOfClass:NSDictionary.class] ||
        ![original[@"server_id"] isEqual:command[@"server_id"]] ||
        ![original[@"author"] isEqual:command[@"origin_sender_id"]] ||
        ![original[@"conversation"] isEqual:command[@"conversation_id"]]) return nil;
    id cardSubtype = command[@"quoted_card_subtype"];
    if (cardSubtype || original[@"app_subtype"]) {
        if (![cardSubtype isEqual:@57] || ![original[@"app_subtype"] isEqual:cardSubtype] ||
            ![original[@"type"] isEqual:@"49"] || original[@"media_kind"] || command[@"quoted_media_kind"] ||
            !weal::person(weal::identifierBytes(original[@"conversation"])) ||
            ![original[@"conversation"] isEqual:original[@"author"]] ||
            ![original[@"server_id"] isEqual:command[@"origin_server_id"]]) return nil;
    }
    id mediaKind = command[@"quoted_media_kind"];
    uint32_t mediaType = wealQuoteMediaType(mediaKind);
    if (mediaKind || original[@"media_kind"]) {
        if (!mediaType || ![mediaKind isEqual:original[@"media_kind"]] ||
            ![original[@"type"] isEqual:[NSString stringWithFormat:@"%u", mediaType]] ||
            ![original[@"server_id"] isEqual:command[@"origin_server_id"]]) return nil;
    } else if (!([original[@"type"] isEqual:@"1"] || [original[@"type"] isEqual:@"49"])) return nil;
    NSString *title = xmlText(command[@"text"]), *body = xmlText(original[@"text"]);
    NSString *author = xmlText(original[@"author"]), *chat = xmlText(original[@"conversation"]);
    if (!title || !body || !author || !chat || !validServerID(command[@"server_id"])) return nil;
    NSString *from = chat, *chatUser = author, *extra = @"";
    if (original[@"created_at"]) {
        id created = original[@"created_at"];
        if (![created isKindOfClass:NSNumber.class] || ![created unsignedLongLongValue] ||
            [created unsignedLongLongValue] > UINT32_MAX ||
            ![original[@"from_user"] isEqual:original[@"conversation"]] ||
            ![original[@"chat_user"] isEqual:original[@"author"]])
            return nil;
        from = xmlText(original[@"from_user"]); chatUser = xmlText(original[@"chat_user"]);
        NSString *source = xmlText(original[@"source_xml"]);
        if (!source) return nil;
        extra = [NSString stringWithFormat:@"<msgsource>%@</msgsource><createtime>%llu</createtime>",
            source, [created unsignedLongLongValue]];
    } else if (mediaType && mediaType != 49) return nil;
    return [NSString stringWithFormat:@"<msg><appmsg appid=\"\" sdkver=\"0\"><title>%@</title><type>57</type>"
        "<refermsg><type>%@</type><svrid>%@</svrid><fromusr>%@</fromusr><chatusr>%@</chatusr>"
        "<displayname>%@</displayname><content>%@</content>%@</refermsg></appmsg></msg>",
        title, original[@"type"], command[@"server_id"], from, chatUser, author, body, extra];
}

struct Record {
    std::mutex lock;
    NSDictionary *binding;
    WEALTaskLedger *ledger = nil;
    NSString *chat, *clientString;
    uintptr_t base = 0;
    const weal::outbound::Profile *profile = nullptr;
    uint32_t clientNumber = 0;
    uint64_t nativeID = 0;
    uint64_t serverID = 0;
    bool quote = false, completed = false, conflict = false, failed = false;
    bool storedSend = false, queryingStored = false;
    NSDictionary *storedKey = nil;
};
NSDictionary *evidenceLocked(const Record &record) {
    if (record.conflict) return @{@"state":@"conflict"};
    if (!record.nativeID) return nil;
    if (record.failed) return @{@"state":@"native_failed", @"native_id":decimal(record.nativeID)};
    return record.serverID ? @{@"state":@"server_accepted", @"native_id":decimal(record.nativeID), @"server_id":decimal(record.serverID)} :
        @{@"state":@"native_queued", @"native_id":decimal(record.nativeID)};
}
void persistLocked(const Record &record) {
    NSMutableDictionary *entry = [@{@"binding":record.binding} mutableCopy];
    NSDictionary *result = evidenceLocked(record);
    if (result) entry[@"receipt"] = result;
    if (record.storedKey) entry[@"stored_key"] = record.storedKey;
    [record.ledger store:entry];
}
struct PersistCompletion {
    const Record &record;
    ~PersistCompletion() { persistLocked(record); }
};
// Callback owns only its task's identity, never the outgoing body or a borrowed
// native task pointer. It reads the response synchronously while native owns it.
void completed(const std::shared_ptr<Record> &record, uintptr_t task, int transport, int code) {
    std::lock_guard<std::mutex> lock(record->lock);
    PersistCompletion persist{*record};
    record->completed = true; // This callback is the task's terminal completion.
    uintptr_t base = record->base, baseResponse = 0;
    uint32_t id = 0, flags = 0, baseFlags = 0;
    int32_t ret = -1;
    if (!record->profile) { record->conflict = true; return; }
    uintptr_t response = task + (record->quote ? record->profile->quoteResponseOffset : record->profile->textResponseOffset);
    const auto &tables = record->profile->tables;
    if (!task || !table(task, base, record->quote ? tables.quoteTask : tables.textTask) ||
        !read(task + 8, id) || !id || (record->nativeID && id != record->nativeID)) {
        record->conflict = true; return;
    }
    record->nativeID = id;
    if (transport || code) { record->completed = true; record->failed = true; record->conflict |= record->serverID != 0; return; }
    if (!table(response, base, record->quote ? tables.quoteResponse : tables.textResponse) ||
        !read(response + (record->quote ? 0x64 : 0x30), flags) || !(flags & 1) ||
        !read(response + 8, baseResponse) || !table(baseResponse, base, tables.baseResponse) ||
        !read(baseResponse + 0x18, baseFlags) || !(baseFlags & 1) || !read(baseResponse + 0x10, ret)) return;
    if (ret) { record->completed = true; record->failed = true; record->conflict |= record->serverID != 0; return; }
    uint64_t server = 0;
    if (record->quote) {
        // AppMessageResponse: field 4 recipient, 6 client ID, 9 new server ID.
        if ((flags & 0x128) != 0x128 || ![pointedString(response, 0x20) isEqual:record->chat] ||
            ![pointedString(response, 0x28) isEqual:record->clientString] || !read(response + 0x38, server)) return;
    } else {
        uintptr_t array = 0, item = 0, to = 0;
        uint32_t count = 0, size = 0, client = 0, itemFlags = 0;
        if ((flags & 3) != 3 || !read(response + 0x28, count) || count != 1 ||
            !read(response + 0x18, size) || size != 1 || !read(response + 0x10, array) ||
            !read(array, item) || !table(item, base, tables.textResult) ||
            !read(item + 0x34, itemFlags) || (itemFlags & 0x8b) != 0x8b ||
            !read(item + 0x10, ret)) return;
        if (ret) { record->completed = true; record->failed = true; record->conflict |= record->serverID != 0; return; }
        if (!read(item + 8, to) || !table(to, base, tables.recipient) ||
            ![pointedString(to, 8) isEqual:record->chat] ||
            !read(item + 0x18, client) || client != record->clientNumber || !read(item + 0x28, server)) return;
    }
    if (!server || [decimal(server) isEqual:record->binding[@"quoted_server_id"]]) return;
    if (record->failed || (record->serverID && record->serverID != server)) record->conflict = true;
    else { record->serverID = server; record->completed = true; }
}

// This image's function object is 32 bytes, with a 24-byte inline area and a
// target pointer at +24. Use an explicit ABI bridge instead of assuming that
// the host toolchain's std::function has identical layout. The image invokes
// task/int/int as references at vtable +0x30 (observed at 0x3ff80cc).
struct Callback;
using ErasedFunction = void (*)();
extern const ErasedFunction callbackTable[9];
struct Callback {
    const ErasedFunction *vtable = callbackTable;
    std::shared_ptr<Record> record;
    explicit Callback(std::shared_ptr<Record> value) : record(std::move(value)) {}
};
static_assert(sizeof(Callback) == 24);
void destroy(Callback *p) { p->~Callback(); }
void destroyDelete(Callback *p) { delete p; }
Callback *clone(const Callback *p) { return new Callback(p->record); }
void cloneAt(const Callback *p, void *where) { new (where) Callback(p->record); }
bool invoke(Callback *p, void *const *task, const int *category, const int *code) noexcept {
    @autoreleasepool {
        @try { try {
            if (task && category && code) completed(p->record, reinterpret_cast<uintptr_t>(*task), *category, *code);
        } catch (...) {} } @catch (NSException *) {}
    }
    return true;
}
const std::type_info &targetType(const Callback *) { return typeid(Callback); }
const void *target(const Callback *p, const std::type_info &type) { return type == typeid(Callback) ? p : nullptr; }
const ErasedFunction callbackTable[] = {
    reinterpret_cast<ErasedFunction>(&destroy), reinterpret_cast<ErasedFunction>(&destroyDelete),
    reinterpret_cast<ErasedFunction>(&clone), reinterpret_cast<ErasedFunction>(&cloneAt),
    reinterpret_cast<ErasedFunction>(&destroy), reinterpret_cast<ErasedFunction>(&destroyDelete),
    reinterpret_cast<ErasedFunction>(&invoke), reinterpret_cast<ErasedFunction>(&target),
    reinterpret_cast<ErasedFunction>(&targetType)};
struct Function {
    uintptr_t unused[3]{};
    Callback *object;
    explicit Function(std::shared_ptr<Record> record) : object(new Callback(std::move(record))) {}
    ~Function() { delete object; } // Native submit moves this pointer and clears it.
};
static_assert(sizeof(Function) == 32 && offsetof(Function, object) == 24);
using Factory = void *(*)(const void *, const Descriptor *);
using Submit = uint32_t (*)(void *, const void *, Descriptor *, const std::string *, const void *, Function *, Factory);

NSDictionary *evidence(const std::shared_ptr<Record> &record) {
    std::lock_guard<std::mutex> lock(record->lock);
    return record->ledger.healthy ? evidenceLocked(*record) : nil;
}
// The account job completes later, after the caller's submission block or map
// entry can be destroyed. A value parameter gives that block its own shared
// ownership; capturing a reference parameter would borrow the caller's slot.
void queryStoredReceipt(std::shared_ptr<Record> record, NSDictionary *scope) {
    NSDictionary *key;
    {
        std::lock_guard<std::mutex> lock(record->lock);
        if (!record->storedSend || !record->storedKey || record->queryingStored || record->completed || record->conflict) return;
        key = record->storedKey; record->queryingStored = true;
    }
    bool accepted = wealReadNativeStoredSendReceipt(scope, key, ^(id value, NSString *error) {
        std::lock_guard<std::mutex> lock(record->lock);
        record->queryingStored = false;
        if (error || ![value isKindOfClass:NSDictionary.class]) return;
        NSDictionary *result = value;
        if (![result[@"native_id"] isEqual:decimal(record->nativeID)]) { record->conflict = true; persistLocked(*record); return; }
        NSString *state = result[@"state"];
        if ([state isEqual:@"server_accepted"] && validServerID(result[@"server_id"]) &&
            ![result[@"server_id"] isEqual:record->binding[@"quoted_server_id"]]) {
            record->serverID = std::strtoull([result[@"server_id"] UTF8String], nullptr, 10); record->completed = true;
        } else if ([state isEqual:@"native_failed"]) { record->failed = true; record->completed = true; }
        persistLocked(*record);
    });
    if (!accepted) { std::lock_guard<std::mutex> lock(record->lock); record->queryingStored = false; }
}
bool service(uintptr_t base, uintptr_t root, const weal::outbound::Profile &profile, uintptr_t &result) {
    uint8_t live = 0; uintptr_t start = 0;
    return table(root, base, profile.rootTable) && read(root + 0x250, result) && result >= 16 &&
        table(result, base, profile.serviceTable) && read(result - 16 + 0x18, live) && (live & 1) &&
        read(base + profile.serviceTable + 0x28, start) && start == base + profile.serviceStart;
}
bool fingerprint(uintptr_t base, const weal::outbound::Profile &profile) {
    // Full on-disk slice identity has already been checked by image_profile.
    // Recheck the mapped submission, allocation, serialization and completion
    // functions before enabling the binding. No execution during this check.
    std::array<uint8_t, 16384> bytes{};
    constexpr char hex[] = "0123456789abcdef";
    for (size_t index = 0; index < profile.functionCount; ++index) {
        const auto &span = profile.functions[index];
        if (span.bytes > bytes.size() || !wealReadOwnCaptureBytes(nullptr, base + span.rva, bytes.data(), span.bytes)) return false;
        unsigned char digest[32]; CC_SHA256(bytes.data(), static_cast<CC_LONG>(span.bytes), digest);
        for (size_t i = 0; i < 32; ++i)
            if (hex[digest[i] >> 4] != span.sha256[i * 2] || hex[digest[i] & 15] != span.sha256[i * 2 + 1]) return false;
    }
    return true;
}
#endif
}

@interface WEALVersionedNativeSender : NSObject <WEALCaptureNativeSender>
@end
@implementation WEALVersionedNativeSender {
#if defined(__arm64__)
    std::map<std::string, std::shared_ptr<Record>> _records;
    NSDictionary *_scope;
    WEALTaskLedger *_ledger;
#endif
}
- (BOOL)requiresCapturedQuoteText { return YES; }
- (NSDictionary *)capabilities {
#if defined(__arm64__)
    BOOL available = preparedBase.load() != 0 && (!_scope || _ledger.healthy);
    const auto *profile = preparedProfile.load();
    if (profile && (profile->build == weal::capture::Build::v270645 ||
        profile->build == weal::capture::Build::v270688)) available &= wealNativeStoredSendAvailable();
    BOOL fileQuote = available && profile && (profile->build == weal::capture::Build::v270604 ||
        profile->build == weal::capture::Build::v270645);
    NSArray *media = !fileQuote ? @[] : profile->build == weal::capture::Build::v270645 ?
        @[@"image", @"voice", @"video", @"emoticon", @"file"] : @[@"file"];
    BOOL privateCards = available && profile && profile->build == weal::capture::Build::v270645;
    return @{@"text":@(available), @"quote":@(available), @"private_quote_cards":@(privateCards), @"quote_media_kinds":media};
#else
    return @{@"text":@NO, @"quote":@NO};
#endif
}
- (NSDictionary *)submit:(NSDictionary *)command {
#if defined(__arm64__)
    if (!NSThread.isMainThread || !preparedBase.load()) return nil;
    NSDictionary *scope = @{@"self_id":command[@"self_id"] ?: NSNull.null,
        @"desktop_instance":command[@"desktop_instance"] ?: NSNull.null,
        @"login_session_id":command[@"login_session_id"] ?: NSNull.null};
    if (![scope isEqual:wealNativeLoginSnapshot()]) return nil;
    if (![_scope isEqual:scope]) { _records.clear(); _scope = scope; _ledger = [WEALTaskLedger new]; }
    if (!_ledger.healthy) return nil;
    NSString *taskID = command[@"task_id"], *chat = command[@"conversation_id"], *text = command[@"text"];
    if (![taskID isKindOfClass:NSString.class] || ![[NSUUID alloc] initWithUUIDString:taskID] ||
        ![text isKindOfClass:NSString.class] || !text.length || text.length > 16000 ||
        (!weal::person(weal::identifierBytes(chat)) && !weal::room(weal::identifierBytes(chat)))) return nil;
    auto key = utf8(taskID);
    NSMutableDictionary *binding = [command mutableCopy];
    [binding removeObjectForKey:@"text"]; [binding removeObjectForKey:@"captured_quote"];
    auto found = _records.find(key);
    if (found != _records.end()) return [binding isEqual:found->second->binding] ? evidence(found->second) : nil;
    NSDictionary *saved = [_ledger task:taskID];
    if (saved) return [binding isEqual:saved[@"binding"]] ? saved[@"receipt"] : nil;
    if (!_ledger.healthy) return nil;
    // Completed native objects retain no place in the active map. Their small
    // immutable identity and final evidence remain in the disk ledger. A late
    // callback still owns its Record and can invalidate contradictory evidence.
    for (auto it = _records.begin(); it != _records.end();) {
        bool done;
        { std::lock_guard<std::mutex> lock(it->second->lock); done = it->second->completed; }
        if (done) it = _records.erase(it); else ++it;
    }
    // This is an in-flight bound, not a lifetime sending limit.
    if (_records.size() >= 4096) return nil;
    bool quote = [command[@"kind"] isEqual:@"quote"];
    if (!quote && ![command[@"kind"] isEqual:@"text"]) return nil;
    NSString *payload = quote ? quoteXML(command) : text;
    if (!payload) return nil;
    auto body = utf8(payload), recipient = utf8(chat), account = utf8(command[@"self_id"]);
    if (body.empty() || body.size() > 262144) return nil;
    auto record = std::make_shared<Record>();
    record->binding = [binding copy]; record->chat = [chat copy]; record->quote = quote;
    record->ledger = _ledger;
    record->base = preparedBase.load();
    record->profile = preparedProfile.load();
    if (!record->profile) return nil;
    record->storedSend = record->profile->build == weal::capture::Build::v270645 ||
        record->profile->build == weal::capture::Build::v270688;
    if ((record->storedSend && !wealNativeStoredSendAvailable()) || (!record->storedSend && command[@"quoted_card_subtype"])) return nil;
    if (![_ledger reserve:taskID binding:binding]) return nil;
    if (record->storedSend) {
        _records.emplace(key, record); // Reserve exactly once before the client can insert/send.
        bool accepted = wealSubmitNativeStoredMessage(scope, chat, text, quote ? command[@"captured_quote"] : nil,
            ^(id value, NSString *error) {
                {
                    std::lock_guard<std::mutex> lock(record->lock);
                    if (error || ![value isKindOfClass:NSDictionary.class] || !validServerID(value[@"native_id"])) {
                        // Submission may already be in the native queue. Never
                        // retry it through the former CGI-only path.
                        record->completed = true; persistLocked(*record); return;
                    }
                    record->storedKey = [value copy]; record->nativeID = std::strtoull([value[@"native_id"] UTF8String], nullptr, 10);
                    persistLocked(*record);
                }
                queryStoredReceipt(record, scope);
            });
        if (!accepted) { std::lock_guard<std::mutex> lock(record->lock); record->completed = true; persistLocked(*record); }
        return evidence(record);
    }
    unsigned long long sequence = [[_ledger task:taskID][@"sequence"] unsignedLongLongValue];
    if (!_ledger.healthy || !sequence || sequence > UINT32_MAX) return nil;
    // A login-lifetime unique correlation number. Never report it as a native
    // ID. Unlike a random uint32, it cannot collide after old records retire.
    record->clientNumber = static_cast<uint32_t>(sequence);
    record->clientString = NSUUID.UUID.UUIDString.lowercaseString;
    auto client = utf8(record->clientString);
    uint32_t created = static_cast<uint32_t>(NSDate.date.timeIntervalSince1970);
    Descriptor descriptor(quote); Parameters270645 parameters; std::string empty;
    TextRequest textRequest(record->base, recipient, body, created, record->clientNumber, record->profile->tables);
    QuoteRequest quoteRequest(record->base, account, recipient, body, client, created, record->profile->tables);
    Function callback(record);
    _records.emplace(key, record); // Reserve before any native side effect.
    __block uint32_t nativeID = 0;
    auto submit = reinterpret_cast<Submit>(record->base + record->profile->submit);
    auto factory = reinterpret_cast<Factory>(record->base + (quote ? record->profile->quoteFactory : record->profile->textFactory));
    const void *request = quote ? static_cast<const void *>(&quoteRequest.request) : &textRequest.request;
    // Block captures pointers to local owned prototypes; it is never retained.
    auto *descriptorPtr = &descriptor; auto *callbackPtr = &callback;
    bool same = wealWithNativeLogin(scope, ^(uintptr_t base, uintptr_t root) {
        uintptr_t target = 0;
        if (base != record->base || !service(base, root, *record->profile, target)) return;
        nativeID = submit(reinterpret_cast<void *>(target), request, descriptorPtr, &empty, &parameters, callbackPtr, factory);
    });
    {
        std::lock_guard<std::mutex> lock(record->lock);
        if (!same || (record->nativeID && record->nativeID != nativeID)) record->conflict = true;
        else record->nativeID = nativeID;
        persistLocked(*record);
    }
    return evidence(record);
#else
    (void)command; return nil;
#endif
}
- (NSDictionary *)receipt:(NSDictionary *)command {
#if defined(__arm64__)
    if (!NSThread.isMainThread || ![_scope isEqual:wealNativeLoginSnapshot()]) return nil;
    auto found = _records.find(utf8(command[@"task_id"]));
    NSDictionary *stored = found == _records.end() ? [_ledger task:command[@"task_id"]] : nil;
    NSDictionary *binding = stored ? stored[@"binding"] : found == _records.end() ? nil : found->second->binding;
    if (!_ledger.healthy || !binding) return nil;
    // The gate supplies its immutable binding (without text or quote source).
    for (NSString *key in command)
        if (![command[key] isEqual:binding[key]]) return nil;
    if (!stored) queryStoredReceipt(found->second, _scope);
    return stored ? stored[@"receipt"] : evidence(found->second);
#else
    (void)command; return nil;
#endif
}
@end

bool wealPrepareNativeSenderAtStartup(const WEALCaptureImage &image) {
#if defined(__arm64__)
    if (!image.base || !image.profile || preparedBase.load()) return false;
    const auto *profile = weal::outbound::forBuild(image.profile->build);
    if (!profile || !fingerprint(image.base, *profile)) return false;
    preparedProfile.store(profile);
    preparedBase.store(image.base); return true;
#else
    (void)image; return false;
#endif
}
id<WEALCaptureNativeSender> wealNativeSender(void) {
#if defined(__arm64__)
    if (!NSThread.isMainThread || !preparedBase.load() || !stringABI()) return nil;
    static WEALVersionedNativeSender *sender = [WEALVersionedNativeSender new];
    return sender;
#else
    return nil;
#endif
}
