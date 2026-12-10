#import "native_message_store.h"
#import "login_lifecycle.h"
#import "network_capture.h"
#import "../receive/text_quote.h"
#include "../identifiers.h"
#include <CommonCrypto/CommonDigest.h>
#include <array>
#include <atomic>
#include <cstring>
#include <memory>
#include <string>
#include <typeinfo>
#include <utility>
#include <vector>

namespace {
// Nontrivial destruction is intentional: this image returns a shared_ptr in
// arm64 x8, including though its two-word representation fits x0/x1. Ownership
// is managed by HeldPair; this ABI carrier must stay exactly sixteen bytes.
struct NativePair {
    uintptr_t object = 0, owner = 0;
    ~NativePair() {}
};
static_assert(sizeof(NativePair) == 16);
struct NativeVector { uintptr_t begin = 0, end = 0, capacity = 0; };
struct NativeOptions { alignas(8) uint8_t bytes[0x50]{}; };
struct NativeTimeInterval { uint32_t first, last; };
struct NativeHistoryPosition {
    uint32_t created = 0;
    uint64_t sort = 0;
    uint32_t local = 0;
    bool operator==(const NativeHistoryPosition &other) const {
        return created == other.created && sort == other.sort && local == other.local;
    }
};
struct NativeMessage { alignas(8) uint8_t bytes[0x268]{}; }; // optional<Message>
struct NativeInfo { alignas(8) uint8_t bytes[0x330]{}; };
struct NativeSource { alignas(8) uint8_t bytes[0x50]{}; };
struct NativeSendResult { alignas(8) uint8_t bytes[0x30]{}; };
struct SourceLocation {
    const char *function, *file;
    uint32_t line, padding;
    uintptr_t address;
};
static_assert(sizeof(SourceLocation) == 32 && sizeof(NativeVector) == 24);
static_assert(sizeof(NativeTimeInterval) == 8 && sizeof(NativeHistoryPosition) == 24);
static_assert(offsetof(NativeHistoryPosition, sort) == 8 && offsetof(NativeHistoryPosition, local) == 16);
struct NativeFunction;
struct Runtime {
    uintptr_t base = 0;
    weal::capture::Build build = weal::capture::Build::v270645;
    NativePair (*scheduler)(uintptr_t) = nullptr;
    NativePair (*context)(uintptr_t) = nullptr;
    NativePair (*registry)(uintptr_t) = nullptr;
    NativePair (*manager)(uintptr_t) = nullptr;
    NativePair (*schedule)(uintptr_t, const SourceLocation *, NativeFunction *, uint32_t) = nullptr;
    void (*releaseWeak)(uintptr_t) = nullptr;
    NativeOptions (*options)() = nullptr;
    NativeVector (*around)(uintptr_t, const std::string *, uint64_t, uint32_t, uint32_t, const NativeOptions *) = nullptr;
    NativeVector (*historyFirst)(uintptr_t, const std::string *, const NativeTimeInterval *, uint32_t, const NativeOptions *) = nullptr;
    NativeVector (*historyNext)(uintptr_t, const std::string *, const NativeTimeInterval *, const NativeHistoryPosition *,
                                uint32_t, const NativeOptions *) = nullptr;
    void (*destroyVector)(NativeVector *) = nullptr;
    NativePair (*textObject)() = nullptr;
    NativePair (*quoteObject)(const NativeInfo *, const std::string *, const NativeSource *) = nullptr;
    uintptr_t (*assignString)(uintptr_t, const char *, size_t) = nullptr;
    NativeSendResult (*send)(uintptr_t, const NativePair *) = nullptr;
    void (*destroySendResult)(NativeSendResult *) = nullptr;
    NativeMessage (*byLocal)(uintptr_t, const std::string *, uint32_t, uint32_t) = nullptr;
    NativeMessage (*byServer)(uintptr_t, const std::string *, uint64_t, uint32_t) = nullptr;
    void (*destroyMessage)(uintptr_t) = nullptr;
    NativeInfo (*messageInfo)(uintptr_t) = nullptr;
    void (*destroyInfo)(NativeInfo *) = nullptr;
    void (*source)(NativeSource *) = nullptr;
    void (*destroySource)(NativeSource *) = nullptr;
};
Runtime runtime;
std::atomic<bool> prepared{false};
std::atomic<bool> historyIntervalPrepared{false};
std::atomic<bool> storedSendPrepared{false};

struct HeldPair {
    NativePair pair;
    void (*releaseWeak)(uintptr_t) = nullptr;
    HeldPair() = default;
    HeldPair(const HeldPair &) = delete;
    HeldPair &operator=(const HeldPair &) = delete;
    ~HeldPair() { reset(); }
    void reset() {
        uintptr_t owner = std::exchange(pair.owner, 0);
        pair.object = 0;
        if (!owner) return;
        auto count = reinterpret_cast<int64_t *>(owner + 8);
        if (__atomic_fetch_sub(count, 1, __ATOMIC_ACQ_REL) == 0) {
            auto table = *reinterpret_cast<uintptr_t **>(owner);
            reinterpret_cast<void (*)(uintptr_t)>(table[2])(owner);
            releaseWeak(owner);
        }
    }
    void take(NativePair value, const Runtime &api) {
        reset(); pair = value; releaseWeak = api.releaseWeak;
    }
    explicit operator bool() const { return pair.object && pair.owner; }
};
struct OwnedContext {
    Runtime api;
    uintptr_t root = 0;
    HeldPair scheduler, context, registry;
};
template<class T> bool read(uintptr_t address, T &out) {
    return wealReadOwnCaptureBytes(nullptr, address, &out, sizeof(out)) == 1;
}
NSString *readString(uintptr_t address, size_t maximum) {
    std::array<uint8_t, 24> storage{};
    if (!read(address, storage)) return nil;
    uint64_t length = storage[23], capacity = 23;
    if (storage[23] & 128) {
        std::memcpy(&address, storage.data(), 8);
        std::memcpy(&length, storage.data() + 8, 8);
        std::memcpy(&capacity, storage.data() + 16, 8);
        capacity &= 0x7fffffffffffffffULL;
    }
    if (!address || length >= capacity || length > maximum) return nil;
    std::vector<uint8_t> bytes(static_cast<size_t>(length) + 1);
    if (!wealReadOwnCaptureBytes(nullptr, address, bytes.data(), bytes.size()) || bytes[length] ||
        std::memchr(bytes.data(), 0, static_cast<size_t>(length))) return nil;
    return [[NSString alloc] initWithBytes:bytes.data() length:static_cast<NSUInteger>(length) encoding:NSUTF8StringEncoding];
}
bool route(NSString *value) {
    if (![value isKindOfClass:NSString.class]) return false;
    const char *text = value.UTF8String;
    return text && (weal::person(text) || weal::room(text));
}
[[maybe_unused]] constexpr weal::capture::FunctionSpan functions[] = {
#include "native_message_store_270645_fingerprints.inc"
};
[[maybe_unused]] constexpr weal::capture::FunctionSpan historyIntervalFunctions[] = {
#include "native_history_interval_270645_fingerprints.inc"
};
[[maybe_unused]] constexpr weal::capture::FunctionSpan storedSendFunctions[] = {
#include "native_stored_send_270645_fingerprints.inc"
};
[[maybe_unused]] constexpr weal::capture::FunctionSpan functions270688[] = {
#include "native_message_store_270688_fingerprints.inc"
};
[[maybe_unused]] constexpr weal::capture::FunctionSpan storedSendFunctions270688[] = {
#include "native_stored_send_270688_fingerprints.inc"
};
template<size_t N> [[maybe_unused]] bool fingerprint(uintptr_t base, const weal::capture::FunctionSpan (&spans)[N]) {
    std::vector<uint8_t> bytes;
    constexpr char hex[] = "0123456789abcdef";
    for (const auto &span : spans) {
        bytes.resize(span.bytes);
        if (!wealReadOwnCaptureBytes(nullptr, base + span.rva, bytes.data(), bytes.size())) return false;
        uint8_t digest[CC_SHA256_DIGEST_LENGTH];
        CC_SHA256(bytes.data(), static_cast<CC_LONG>(bytes.size()), digest);
        char text[65]{};
        for (size_t i = 0; i < sizeof(digest); ++i) { text[i * 2] = hex[digest[i] >> 4]; text[i * 2 + 1] = hex[digest[i] & 15]; }
        if (std::strcmp(text, span.sha256)) return false;
    }
    return true;
}
}

@interface WEALNativeAccountContext ()
- (instancetype)initWithOwned:(std::shared_ptr<OwnedContext>)owned scope:(NSDictionary *)scope;
@end
@implementation WEALNativeAccountContext {
    std::shared_ptr<OwnedContext> _owned;
    NSDictionary *_scope;
}
- (instancetype)initWithOwned:(std::shared_ptr<OwnedContext>)owned scope:(NSDictionary *)scope {
    if ((self = [super init])) { _owned = std::move(owned); _scope = [scope copy]; }
    return self;
}
- (uintptr_t)imageBase { return _owned->api.base; }
- (uintptr_t)root { return _owned->root; }
- (uintptr_t)loginContext { return _owned->context.pair.object; }
- (uintptr_t)serviceRegistry { return _owned->registry.pair.object; }
- (NSDictionary *)scope { return _scope; }
- (BOOL)isCurrent {
    __block bool matches = false;
    return wealWithNativeCallbackLogin(_scope, ^(uintptr_t base) { matches = base == self.imageBase; }) && matches;
}
@end

namespace {
struct Job {
    WEALNativeAccountContext *context;
    WEALNativeAccountJob body;
    WEALNativeAccountJobCompletion completion;
    std::atomic<bool> finished{false};
    Job(WEALNativeAccountContext *bound, WEALNativeAccountJob work, WEALNativeAccountJobCompletion done)
        : context(bound), body([work copy]), completion([done copy]) {}
    void finish(id result, NSString *error) {
        if (finished.exchange(true)) return;
        WEALNativeAccountJobCompletion done = completion;
        WEALNativeAccountContext *bound = context;
        dispatch_async(dispatch_get_main_queue(), ^{
            if (![bound isCurrent]) done(nil, @"login_changed");
            else done(result, error);
        });
    }
    ~Job() { finish(nil, @"native_job_cancelled"); }
};
using ErasedFunction = void (*)();
struct Closure;
extern const ErasedFunction closureTable[9];
struct Closure {
    const ErasedFunction *vtable = closureTable;
    std::shared_ptr<Job> job;
    explicit Closure(std::shared_ptr<Job> value) : job(std::move(value)) {}
};
static_assert(sizeof(Closure) == 24);
void destroy(Closure *value) { value->~Closure(); }
void destroyDelete(Closure *value) { delete value; }
Closure *clone(const Closure *value) { return new Closure(value->job); }
void cloneAt(const Closure *value, void *where) { new (where) Closure(value->job); }
void invoke(Closure *value) noexcept {
    @autoreleasepool {
        const auto job = value->job;
        @try { try {
            if (![job->context isCurrent]) { job->finish(nil, @"login_changed"); return; }
            id result = job->body(job->context);
            job->finish(result, result ? nil : @"native_result_unavailable");
        } catch (...) { job->finish(nil, @"native_job_failed"); } }
        @catch (NSException *) { job->finish(nil, @"native_job_failed"); }
    }
}
const void *target(const Closure *value, const std::type_info &type) { return type == typeid(Closure) ? value : nullptr; }
const std::type_info &targetType(const Closure *) { return typeid(Closure); }
const ErasedFunction closureTable[] = {
    reinterpret_cast<ErasedFunction>(&destroy), reinterpret_cast<ErasedFunction>(&destroyDelete),
    reinterpret_cast<ErasedFunction>(&clone), reinterpret_cast<ErasedFunction>(&cloneAt),
    reinterpret_cast<ErasedFunction>(&destroy), reinterpret_cast<ErasedFunction>(&destroyDelete),
    reinterpret_cast<ErasedFunction>(&invoke), reinterpret_cast<ErasedFunction>(&target),
    reinterpret_cast<ErasedFunction>(&targetType)};
struct NativeFunction {
    uintptr_t unused[3]{};
    Closure *object;
    explicit NativeFunction(std::shared_ptr<Job> job) : object(new Closure(std::move(job))) {}
    ~NativeFunction() { delete object; } // native schedule consumes and clears it
};
static_assert(sizeof(NativeFunction) == 32 && offsetof(NativeFunction, object) == 24);

NSDictionary *project(uintptr_t object, uintptr_t base, NSString *account, NSString *chat) {
    uintptr_t table = 0;
    if (!read(object, table) || table != base + 0x89712a8) return nil;
    NSString *from = readString(object + 0x18, 127), *to = readString(object + 0x30, 127);
    if (!route(from) || !route(to)) return nil;
    bool outgoing = [from isEqual:account] && [to isEqual:chat];
    bool incoming = [from isEqual:chat] && [to isEqual:account];
    if (!outgoing && !incoming) return nil;
    uint64_t server = 0;
    uint32_t type = 0, subtype = 0, created = 0;
    if (!read(object + 0xe0, server) || !server || !read(object + 0xc, type) ||
        !read(object + 0x10, subtype) || !read(object + 0xfc, created) || !created) return nil;
    NSMutableDictionary *message = [@{@"server_id":@(std::to_string(server).c_str()), @"native_type":@(type),
        @"native_subtype":@(subtype), @"created_at":@(created), @"conversation":chat,
        @"from_user":from, @"to_user":to, @"direction":outgoing ? @"outgoing" : @"incoming"} mutableCopy];
    if (type == 1) {
        NSString *author = readString(object + 0x48, 127);
        if (!author || !weal::person(author.UTF8String)) return nil;
        if ((!weal::room(chat.UTF8String) && ![author isEqual:from]) || (outgoing && ![author isEqual:account])) return nil;
        NSString *body = readString(object + 0x118, 65536), *source = readString(object + 0x148, 65536);
        if (!body || !source) return nil;
        message[@"chat_user"] = author; message[@"content"] = body; message[@"source_xml"] = source;
    } else message[@"content_omitted"] = @YES;
    return message;
}
}

bool wealPrepareNativeMessageStoreAtStartup(const WEALCaptureImage &image) {
#if defined(__arm64__)
    if (!image.base || !image.profile) return false;
    const bool newer = image.profile->build == weal::capture::Build::v270688;
    if ((!newer && image.profile->build != weal::capture::Build::v270645) ||
        !(newer ? fingerprint(image.base, functions270688) : fingerprint(image.base, functions))) return false;
    Runtime api;
    api.base = image.base; api.build = image.profile->build;
    const auto address = [&](uintptr_t oldRVA, uintptr_t newRVA) { return image.base + (newer ? newRVA : oldRVA); };
    api.scheduler = reinterpret_cast<decltype(api.scheduler)>(address(0x3d2afe4,0x3d2ac24));
    api.context = reinterpret_cast<decltype(api.context)>(address(0x3d2a8b4,0x3d2a4f4));
    api.registry = reinterpret_cast<decltype(api.registry)>(address(0x3c43b90,0x3c437d0));
    api.manager = reinterpret_cast<decltype(api.manager)>(address(0x2368230,0x23686f0));
    api.schedule = reinterpret_cast<decltype(api.schedule)>(address(0x3c1f9b8,0x3c1f5f8));
    api.releaseWeak = reinterpret_cast<decltype(api.releaseWeak)>(image.base + 0x67ff688);
    // 270688 currently opens the complete stored-send path only. These
    // history pointers remain absent until its independent query review.
    if (!newer) {
        api.options = reinterpret_cast<decltype(api.options)>(image.base + 0x41f43f8);
        api.around = reinterpret_cast<decltype(api.around)>(image.base + 0x2a11780);
        api.destroyVector = reinterpret_cast<decltype(api.destroyVector)>(image.base + 0x23685c0);
    }
    bool historyInterval = !newer && fingerprint(image.base, historyIntervalFunctions);
    if (historyInterval) {
        api.historyFirst = reinterpret_cast<decltype(api.historyFirst)>(image.base + 0x29e9c3c);
        api.historyNext = reinterpret_cast<decltype(api.historyNext)>(image.base + 0x2a1093c);
    }
    bool sends = newer ? fingerprint(image.base, storedSendFunctions270688) : fingerprint(image.base, storedSendFunctions);
    if (sends) {
        api.textObject = reinterpret_cast<decltype(api.textObject)>(image.base + 0x692804);
        api.quoteObject = reinterpret_cast<decltype(api.quoteObject)>(address(0x402d07c,0x402cd3c));
        api.assignString = reinterpret_cast<decltype(api.assignString)>(image.base + 0x1afd0);
        api.send = reinterpret_cast<decltype(api.send)>(address(0x29dcd50,0x29dd210));
        api.destroySendResult = reinterpret_cast<decltype(api.destroySendResult)>(address(0x236eb90,0x236f050));
        api.byLocal = reinterpret_cast<decltype(api.byLocal)>(address(0x29ea2f8,0x29ea7b8));
        api.byServer = reinterpret_cast<decltype(api.byServer)>(address(0x2a00440,0x2a00900));
        api.destroyMessage = reinterpret_cast<decltype(api.destroyMessage)>(address(0x41f3d30,0x41f39f0));
        api.messageInfo = reinterpret_cast<decltype(api.messageInfo)>(address(0x41f991c,0x41f95dc));
        api.destroyInfo = reinterpret_cast<decltype(api.destroyInfo)>(address(0x425f524,0x425f1e4));
        api.source = reinterpret_cast<decltype(api.source)>(address(0x421aff0,0x421acb0));
        api.destroySource = reinterpret_cast<decltype(api.destroySource)>(address(0x421b004,0x421acc4));
    }
    runtime = api;
    historyIntervalPrepared.store(historyInterval, std::memory_order_release);
    storedSendPrepared.store(sends, std::memory_order_release);
    prepared.store(true, std::memory_order_release);
    return true;
#else
    (void)image;
    return false;
#endif
}

bool wealNativeMessageStoreAvailable(void) {
    return prepared.load(std::memory_order_acquire) && runtime.around != nullptr;
}
bool wealNativeHistoryIntervalAvailable(void) {
    return wealNativeMessageStoreAvailable() && historyIntervalPrepared.load(std::memory_order_acquire);
}

bool wealScheduleNativeAccountJob(NSDictionary *scope, WEALNativeAccountJob job,
                                 WEALNativeAccountJobCompletion completion) {
    if (![NSThread isMainThread] || !prepared.load(std::memory_order_acquire) || !scope || !job || !completion) return false;
    auto owned = std::make_shared<OwnedContext>();
    owned->api = runtime;
    bool current = wealWithNativeLogin(scope, ^(uintptr_t base, uintptr_t root) {
        if (base != owned->api.base) return;
        owned->root = root;
        owned->scheduler.take(owned->api.scheduler(root), owned->api);
        owned->context.take(owned->api.context(root), owned->api);
        if (!owned->scheduler || !owned->context) return;
        owned->registry.take(owned->api.registry(owned->context.pair.object), owned->api);
        if (!owned->registry) return;
        // A missing/ended co_scope would run the client's dummy job instead.
        // Do not accept a submission that cannot execute the supplied closure.
    });
    if (!current || !owned->scheduler || !owned->context || !owned->registry) return false;
    uintptr_t coScope = 0;
    uint8_t stopped = 1;
    if (!read(owned->scheduler.pair.object + 0x10, coScope) || !coScope ||
        !read(coScope + 8 + 0xd1, stopped) || stopped) return false;
    WEALNativeAccountContext *context = [[WEALNativeAccountContext alloc] initWithOwned:owned scope:scope];
    if (![context isCurrent]) return false;
    auto state = std::make_shared<Job>(context, job, completion);
    // No lifecycle lock is held here. Even an executor which starts this job
    // inline must be able to await without blocking native login teardown.
    @try { try {
        NativeFunction function(state);
        const SourceLocation source{"WeAL native account job", "native_message_store.mm", 1, 0, 0};
        HeldPair task;
        task.take(owned->api.schedule(owned->scheduler.pair.object, &source, &function, 1), owned->api);
        if (!task) state->finish(nil, @"native_submission_unknown");
        // Native CoScope retains a started task until completion; the closure
        // retains state/context. Dropping this returned share does not cancel.
    } catch (...) { state->finish(nil, @"native_submission_failed"); } }
    @catch (NSException *) { state->finish(nil, @"native_submission_failed"); }
    return true;
}

bool wealReadNativeHistoryPage(NSDictionary *scope, NSString *conversation,
    uint64_t anchor, uint32_t before, uint32_t after, WEALNativeAccountJobCompletion completion) {
    if (!wealNativeMessageStoreAvailable() || !route(conversation) || !anchor || before > 100 || after > 100 || before + after > 100 || !(before + after)) return false;
    NSString *chat = [conversation copy];
    return wealScheduleNativeAccountJob(scope, ^id(WEALNativeAccountContext *context) {
        const Runtime api = runtime;
        HeldPair manager;
        manager.take(api.manager(context.serviceRegistry), api);
        if (!manager || ![context isCurrent]) return nil;
        NativeOptions options = api.options();
        const std::string target(chat.UTF8String);
        NativeVector messages = api.around(manager.pair.object, &target, anchor, before, after, &options);
        struct Cleanup { NativeVector *value; Runtime api; ~Cleanup() { api.destroyVector(value); } } cleanup{&messages, api};
        if (![context isCurrent] || messages.end < messages.begin || messages.capacity < messages.end ||
            (messages.end - messages.begin) % 0x260 || (messages.end - messages.begin) / 0x260 > 201) return nil;
        NSString *account = scope[@"self_id"];
        if (![account isKindOfClass:NSString.class] || !weal::person(account.UTF8String)) return nil;
        NSMutableArray *output = [NSMutableArray array];
        for (uintptr_t object = messages.begin; object != messages.end; object += 0x260) {
            NSDictionary *message = project(object, api.base, account, chat);
            if (!message) return nil; // an incomplete projection is not an empty successful page
            [output addObject:message];
        }
        return @{@"conversation":chat, @"anchor":@(std::to_string(anchor).c_str()), @"messages":output,
            @"native_count":@((messages.end - messages.begin) / 0x260), @"source":@"native_message_manager_270645"};
    }, completion);
}


bool wealNativeStoredSendAvailable(void) {
    return prepared.load(std::memory_order_acquire) && storedSendPrepared.load(std::memory_order_acquire);
}

namespace {
struct MessageCleanup {
    NativeMessage *value; const Runtime &api;
    ~MessageCleanup() { if (value->bytes[0x260]) api.destroyMessage(reinterpret_cast<uintptr_t>(value->bytes)); }
};
NSString *decimalString(uint64_t value) { return @(std::to_string(value).c_str()); }
bool decimalValue(id text, uint64_t &value) {
    if (![text isKindOfClass:NSString.class] || ![text length]) return false;
    const char *bytes = [text UTF8String];
    value = 0;
    for (size_t i = 0; bytes[i]; ++i) {
        if (bytes[i] < '0' || bytes[i] > '9' || value > (UINT64_MAX - (bytes[i] - '0')) / 10) return false;
        value = value * 10 + bytes[i] - '0';
    }
    return value && [text isEqual:decimalString(value)];
}
bool historyNumber(id raw, uint32_t &value) {
    if (![raw isKindOfClass:NSNumber.class] || CFGetTypeID((__bridge CFTypeRef)raw) == CFBooleanGetTypeID() ||
        CFNumberIsFloatType((__bridge CFNumberRef)raw) || [raw longLongValue] < 0 ||
        [raw unsignedLongLongValue] > UINT32_MAX) return false;
    value = [raw unsignedIntValue];
    return true;
}
bool historyPosition(id cursor, NativeHistoryPosition &position) {
    return [cursor isKindOfClass:NSDictionary.class] && [cursor count] == 3 &&
        historyNumber(cursor[@"created_at"], position.created) && position.created &&
        historyNumber(cursor[@"local_id"], position.local) && position.local &&
        ([cursor[@"sort_id"] isEqual:@"0"] || decimalValue(cursor[@"sort_id"], position.sort));
}
NSDictionary *historyCursor(const NativeHistoryPosition &position) {
    return @{@"created_at":@(position.created), @"sort_id":decimalString(position.sort), @"local_id":@(position.local)};
}
// An interval intentionally returns safe record headers for all native types.
// It does not promote historical rows to incoming events or load attachment data.
NSDictionary *projectIntervalRow(uintptr_t object, uintptr_t base, NSString *account, NSString *chat,
    NativeHistoryPosition &position, const NativeTimeInterval &range, NSUInteger &textBudget) {
    uintptr_t vtable = 0;
    if (!read(object, vtable) || vtable != base + 0x89712a8) return nil;
    NSString *from = readString(object + 0x18, 127), *to = readString(object + 0x30, 127);
    const bool group = weal::room(weal::identifierBytes(chat));
    const bool ownRoute = [from isEqual:account] && [to isEqual:chat];
    if (!ownRoute && !([from isEqual:chat] && [to isEqual:account])) return nil;
    uint32_t type = 0, subtype = 0;
    uint64_t server = 0;
    if (!read(object + 0xfc, position.created) || !position.created || position.created < range.first || position.created > range.last ||
        !read(object + 0xe8, position.sort) || !read(object + 0xdc, position.local) || !position.local ||
        !read(object + 0xe0, server) || !read(object + 0xc, type) || !read(object + 0x10, subtype)) return nil;
    NSString *author = readString(object + 0x48, 127);
    const bool storedAuthor = author && weal::person(weal::identifierBytes(author));
    const bool own = ownRoute || (group && storedAuthor && [author isEqual:account]);
    NSMutableDictionary *row = [@{@"conversation":chat, @"from_user":from, @"to_user":to,
        @"created_at":@(position.created), @"local_id":@(position.local),
        @"native_type":@(type), @"native_subtype":@(subtype), @"direction":own ? @"outgoing" : @"incoming"} mutableCopy];
    if (server) row[@"server_id"] = decimalString(server);
    if (own) row[@"chat_user"] = account;
    else if (!group) row[@"chat_user"] = chat;
    else if (storedAuthor) row[@"chat_user"] = author;

    const bool textAuthor = storedAuthor && (group ? !ownRoute || [author isEqual:account] : [author isEqual:from]);
    const bool card = type == 49 && subtype != 8;
    if (textBudget && textAuthor && (type == 1 || card || type == 10000)) {
        NSString *body = readString(object + 0x118, (card ? 65536 : 16384) + 130);
        if (card) {
            if (group) {
                NSString *prefix = [author stringByAppendingString:@":\n"];
                if (![body hasPrefix:prefix]) prefix = [author stringByAppendingString:@":\r\n"];
                if ([body hasPrefix:prefix]) body = [body substringFromIndex:prefix.length];
            }
            body = wealVisibleHistoryCardText(body, row[@"server_id"]);
        } else if (type == 10000 && [body containsString:@"<"]) body = nil;
        if (body.length && [body lengthOfBytesUsingEncoding:NSUTF8StringEncoding] <= 16384) {
            NSData *encoded = [NSJSONSerialization dataWithJSONObject:@[body] options:0 error:nullptr];
            if (encoded.length && encoded.length <= textBudget) {
                textBudget -= encoded.length;
                row[@"content"] = body;
                return row;
            }
        }
    }
    row[@"content_omitted"] = @YES;
    return row;
}
bool originalMatches(uintptr_t object, const Runtime &api, NSDictionary *scope, NSString *chat, NSDictionary *quote) {
    uintptr_t table = 0; uint64_t server = 0, expected = 0; uint32_t type = 0, subtype = 0, created = 0;
    if (!decimalValue(quote[@"server_id"], expected) || !read(object, table) || table != api.base + 0x89712a8 ||
        !read(object + 0xe0, server) || server != expected || !read(object + 0xc, type) ||
        !read(object + 0x10, subtype) || !read(object + 0xfc, created)) return false;
    NSString *from = readString(object + 0x18, 127), *to = readString(object + 0x30, 127), *author = readString(object + 0x48, 127);
    if (![from isEqual:chat] || ![to isEqual:scope[@"self_id"]] || ![author isEqual:quote[@"author"]] ||
        ![chat isEqual:quote[@"conversation"]] || ![decimalString(type) isEqual:quote[@"type"]]) return false;
    if (quote[@"created_at"] && [quote[@"created_at"] unsignedLongLongValue] != created) return false;
    if (quote[@"app_subtype"]) return type == 49 && subtype == 57 && [quote[@"app_subtype"] isEqual:@57] &&
        weal::person(weal::identifierBytes(chat)) && [author isEqual:chat] && !quote[@"media_kind"];
    if (type == 49) return subtype == ([quote[@"media_kind"] isEqual:@"file"] ? 6u : 57u);
    return type == 1 || type == 3 || type == 34 || type == 43 || type == 47;
}
NSDictionary *storedKey(NativeSendResult &result, NSString *chat, bool quote, const Runtime &api) {
    uint32_t category = 0, code = 0, created = 0, local = 0; uintptr_t key = 0, owner = 0; uint8_t present = 0;
    auto address = reinterpret_cast<uintptr_t>(result.bytes);
    if (!read(address, category) || !read(address + 4, code) || category || code ||
        !read(address + 0x20, key) || !read(address + 0x28, owner) || !key || !owner ||
        !read(key + 0x40, present) || present != 1 || ![readString(key, 127) isEqual:chat] ||
        !read(key + 0x18, created) || !created || !read(key + 0x1c, local) || !local) return nil;
    return @{@"conversation":chat, @"local_id":decimalString(local), @"created_at":@(created),
        @"native_id":decimalString((uint64_t(created) << 32) | local),
        @"native_type":@(quote ? 49 : 1), @"native_subtype":@(quote ? 57 : 0),
        @"source":api.build == weal::capture::Build::v270688 ? @"native_message_manager_270688" : @"native_message_manager_270645"};
}
}

bool wealReadNativeHistoryIntervalPage(NSDictionary *scope, NSString *conversation,
    uint32_t from, uint32_t to, uint32_t limit, NSDictionary *cursor, WEALNativeAccountJobCompletion completion) {
    if (!wealNativeHistoryIntervalAvailable() || ![scope isKindOfClass:NSDictionary.class] || !route(conversation) ||
        !limit || limit > 64 || from >= to) return false;
    NSString *account = [scope[@"self_id"] copy];
    if (!account || !weal::person(weal::identifierBytes(account)) || [account isEqual:conversation]) return false;
    const NativeTimeInterval range{from, to - 1};
    NativeHistoryPosition start;
    const bool continuing = cursor != nil;
    if (continuing && (!historyPosition(cursor, start) || start.created < range.first || start.created > range.last)) return false;
    NSString *chat = [conversation copy];
    return wealScheduleNativeAccountJob(scope, ^id(WEALNativeAccountContext *context) {
        const Runtime api = runtime;
        HeldPair manager;
        manager.take(api.manager(context.serviceRegistry), api);
        if (!manager || ![context isCurrent]) return nil;
        NativeOptions options = api.options();
        const std::string target(chat.UTF8String);
        NativeVector messages = continuing
            ? api.historyNext(manager.pair.object, &target, &range, &start, limit, &options)
            : api.historyFirst(manager.pair.object, &target, &range, limit, &options);
        struct Cleanup { NativeVector *value; const Runtime &api; ~Cleanup() { api.destroyVector(value); } } cleanup{&messages, api};
        constexpr uintptr_t stride = 0x260;
        if (![context isCurrent] || messages.end < messages.begin || messages.capacity < messages.end ||
            (!messages.begin && messages.capacity) || (messages.end - messages.begin) % stride) return nil;
        const NSUInteger count = (messages.end - messages.begin) / stride;
        if (count > limit) return nil;
        NSMutableArray *rows = [NSMutableArray arrayWithCapacity:count];
        NSMutableSet *seen = [NSMutableSet setWithCapacity:count];
        NSDictionary *next = nil;
        NSUInteger textBudget = 96 * 1024;
        for (uintptr_t object = messages.begin; object != messages.end; object += stride) {
            if (![context isCurrent]) return nil;
            NativeHistoryPosition position;
            NSDictionary *row = projectIntervalRow(object, api.base, account, chat, position, range, textBudget);
            if (!row) return nil;
            if (continuing && position == start) continue;
            NSDictionary *key = historyCursor(position);
            if ([seen containsObject:key] || (continuing && position.created > start.created)) return nil;
            [seen addObject:key];
            [rows addObject:row];
            next = key;
        }
        if (![context isCurrent]) return nil;
        // An empty page can reflect eviction or a native read error. It does
        // not prove exhaustion and must never advance a durable source boundary.
        return @{@"scope":context.scope, @"conversation":chat, @"from_s":@(from), @"to_s":@(to),
            @"messages":rows, @"native_count":@(count), @"next":next ?: (id)NSNull.null, @"complete":@NO,
            @"source":@"native_message_manager_270645"};
    }, completion);
}

bool wealSubmitNativeStoredMessage(NSDictionary *scope, NSString *conversation, NSString *text,
    NSDictionary *quote, WEALNativeAccountJobCompletion completion) {
    if (!wealNativeStoredSendAvailable() || !route(conversation) || ![text isKindOfClass:NSString.class] ||
        !text.length || text.length > 16000 || [text rangeOfString:@"\0"].location != NSNotFound ||
        (quote && ![quote isKindOfClass:NSDictionary.class])) return false;
    NSString *chat = [conversation copy], *body = [text copy]; NSDictionary *original = [quote copy];
    return wealScheduleNativeAccountJob(scope, ^id(WEALNativeAccountContext *context) {
        const Runtime api = runtime;
        HeldPair manager; manager.take(api.manager(context.serviceRegistry), api);
        if (!manager || ![context isCurrent]) return nil;
        const std::string target(chat.UTF8String), content(body.UTF8String);
        HeldPair ui;
        if (original) {
            uint64_t server = 0;
            if (!decimalValue(original[@"server_id"], server)) return nil;
            NativeMessage message = api.byServer(manager.pair.object, &target, server, 0);
            MessageCleanup messageCleanup{&message, api};
            if (!message.bytes[0x260] || ![context isCurrent] ||
                !originalMatches(reinterpret_cast<uintptr_t>(message.bytes), api, scope, chat, original)) return nil;
            NativeInfo info = api.messageInfo(reinterpret_cast<uintptr_t>(message.bytes));
            struct InfoCleanup { NativeInfo *value; const Runtime &api; ~InfoCleanup() { api.destroyInfo(value); } } infoCleanup{&info, api};
            NativeSource source; api.source(&source);
            struct SourceCleanup { NativeSource *value; const Runtime &api; ~SourceCleanup() { api.destroySource(value); } } sourceCleanup{&source, api};
            // The client's quote factory owns the copied MessageInfo and fills
            // type 49/subtype 57, reply text, byte count and source metadata.
            ui.take(api.quoteObject(&info, &content, &source), api);
        } else {
            ui.take(api.textObject(), api);
            if (!ui) return nil;
            uint32_t type = 1;
            std::memcpy(reinterpret_cast<void *>(ui.pair.object + 0xe4), &type, 4);
            api.assignString(ui.pair.object + 0x5a8, content.data(), content.size());
        }
        if (!ui || ![context isCurrent]) return nil;
        api.assignString(ui.pair.object + 0x90, target.data(), target.size());
        // This single invocation owns both insertion and network submission.
        // No separate CGI send or later record insertion is performed.
        NativeSendResult result = api.send(manager.pair.object, &ui.pair);
        struct ResultCleanup { NativeSendResult *value; const Runtime &api; ~ResultCleanup() { api.destroySendResult(value); } } cleanup{&result, api};
        if (![context isCurrent]) return nil;
        return storedKey(result, chat, original != nil, api);
    }, completion);
}

bool wealReadNativeStoredSendReceipt(NSDictionary *scope, NSDictionary *localKey, WEALNativeAccountJobCompletion completion) {
    if (!wealNativeStoredSendAvailable() || ![localKey isKindOfClass:NSDictionary.class]) return false;
    NSDictionary *key = [localKey copy]; NSString *chat = key[@"conversation"];
    uint64_t local = 0, created = [key[@"created_at"] unsignedLongLongValue];
    uint32_t expectedType = [key[@"native_type"] unsignedIntValue], expectedSubtype = [key[@"native_subtype"] unsignedIntValue];
    if (!route(chat) || !decimalValue(key[@"local_id"], local) || local > UINT32_MAX || !created || created > UINT32_MAX ||
        !((expectedType == 1 && expectedSubtype == 0) || (expectedType == 49 && expectedSubtype == 57))) return false;
    return wealScheduleNativeAccountJob(scope, ^id(WEALNativeAccountContext *context) {
        const Runtime api = runtime;
        HeldPair manager; manager.take(api.manager(context.serviceRegistry), api);
        if (!manager || ![context isCurrent]) return nil;
        const std::string target(chat.UTF8String);
        NativeMessage message = api.byLocal(manager.pair.object, &target, static_cast<uint32_t>(local), static_cast<uint32_t>(created));
        MessageCleanup cleanup{&message, api};
        if (!message.bytes[0x260] || ![context isCurrent]) return nil;
        uintptr_t object = reinterpret_cast<uintptr_t>(message.bytes), table = 0;
        uint32_t foundLocal = 0, foundTime = 0, type = 0, subtype = 0, state = 0; uint64_t server = 0;
        if (!read(object, table) || table != api.base + 0x89712a8 ||
            !read(object + 0xdc, foundLocal) || foundLocal != local || !read(object + 0xfc, foundTime) || foundTime != created ||
            !read(object + 0xc, type) || type != expectedType || !read(object + 0x10, subtype) || subtype != expectedSubtype ||
            ![readString(object + 0x18, 127) isEqual:scope[@"self_id"]] || ![readString(object + 0x30, 127) isEqual:chat] ||
            !read(object + 0x100, state) || !read(object + 0xe0, server)) return nil;
        NSString *identity = decimalString((created << 32) | local);
        if (state == 2 && server) return @{@"state":@"server_accepted", @"native_id":identity, @"server_id":decimalString(server)};
        if (state == 5 && !server) return @{@"state":@"native_failed", @"native_id":identity};
        // No server acknowledgement is inferred from a local key or queueing.
        if (state == 1 && !server) return @{@"state":@"native_queued", @"native_id":identity};
        return nil;
    }, completion);
}
