// Self-owned objects and functions only. Does not load/link/run WeChat, access
// account files, open IPC or install a callback in another application.
#include "../weal/native/macos/capture/native_message_store.mm"
#include <cassert>
#include <cstdlib>
#include <stdexcept>

namespace {
bool fixtureCurrent = true, fixtureLifecycleLock = false, fixtureCoroutine = false;
unsigned fixtureDestroyed = 0, fixtureVectors = 0, fixtureQueries = 0, fixtureCalls = 0;
constexpr uintptr_t fixtureBase = 0x100000000ULL;
std::array<uint8_t, 0x150> fixtureCoScope{};
std::array<uintptr_t, 8> fixtureScheduler{};
std::array<uintptr_t, 4> fixtureContext{}, fixtureRegistry{}, fixtureManager{}, fixtureRoot{};
struct Owner {
    uintptr_t *vtable;
    int64_t strong = 0, weak = 0;
    Closure *closure = nullptr;
    void (*cleanup)(uintptr_t) = nullptr;
    uintptr_t owned = 0;
};
void fixtureDestroy(uintptr_t value) {
    auto owner = reinterpret_cast<Owner *>(value);
    if (owner->cleanup) owner->cleanup(owner->owned);
    delete owner->closure; owner->closure = nullptr; ++fixtureDestroyed;
}
uintptr_t fixtureOwnerTable[3]{0, 0, reinterpret_cast<uintptr_t>(&fixtureDestroy)};
NativePair fixturePair(uintptr_t object, Closure *closure = nullptr) {
    NativePair value;
    value.object = object;
    value.owner = reinterpret_cast<uintptr_t>(new Owner{fixtureOwnerTable, 0, 0, closure});
    return value;
}
void fixtureWeak(uintptr_t value) { delete reinterpret_cast<Owner *>(value); }
std::vector<NativePair> fixturePending;
NativePair fixtureGetScheduler(uintptr_t root) { assert(root == reinterpret_cast<uintptr_t>(fixtureRoot.data())); return fixturePair(reinterpret_cast<uintptr_t>(fixtureScheduler.data())); }
NativePair fixtureGetContext(uintptr_t root) { assert(root == reinterpret_cast<uintptr_t>(fixtureRoot.data())); return fixturePair(reinterpret_cast<uintptr_t>(fixtureContext.data())); }
NativePair fixtureGetRegistry(uintptr_t context) { assert(context == reinterpret_cast<uintptr_t>(fixtureContext.data())); return fixturePair(reinterpret_cast<uintptr_t>(fixtureRegistry.data())); }
NativePair fixtureGetManager(uintptr_t registry) {
    assert(fixtureCoroutine && !fixtureLifecycleLock && registry == reinterpret_cast<uintptr_t>(fixtureRegistry.data()));
    return fixturePair(reinterpret_cast<uintptr_t>(fixtureManager.data()));
}
NativePair fixtureSchedule(uintptr_t scheduler, const SourceLocation *source, NativeFunction *function, uint32_t flag) {
    assert(!fixtureLifecycleLock && scheduler == reinterpret_cast<uintptr_t>(fixtureScheduler.data()));
    assert(source && source->function && flag == 1);
    Closure *closure = function->object;
    assert(closure && closure->vtable[6] == reinterpret_cast<ErasedFunction>(&invoke));
    function->object = nullptr;
    NativePair pair = fixturePair(0x1234, closure);
    reinterpret_cast<Owner *>(pair.owner)->strong = 1; // returned owner plus native CoScope owner
    fixturePending.push_back(pair);
    return pair;
}
NativeOptions fixtureOptions() { NativeOptions value; float one = 1; std::memcpy(value.bytes + 0x28, &one, 4); value.bytes[0x4c] = 1; return value; }
void putMessage(uint8_t *message, const std::string &from, const std::string &to, const std::string &author,
                uint64_t server, const std::string &body) {
    uintptr_t table = fixtureBase + 0x89712a8;
    uint32_t type = 1, time = 1800000000;
    std::memcpy(message, &table, 8); std::memcpy(message + 0xc, &type, 4);
    std::memcpy(message + 0xe0, &server, 8); std::memcpy(message + 0xfc, &time, 4);
    new (message + 0x18) std::string(from); new (message + 0x30) std::string(to);
    new (message + 0x48) std::string(author); new (message + 0x118) std::string(body);
    new (message + 0x148) std::string("<msgsource/>");
}
NativeVector fixtureAround(uintptr_t manager, const std::string *chat, uint64_t anchor,
    uint32_t before, uint32_t after, const NativeOptions *options) {
    assert(fixtureCoroutine && !fixtureLifecycleLock && manager == reinterpret_cast<uintptr_t>(fixtureManager.data()));
    assert(anchor == 110 && before == 0 && after == 2 && options->bytes[0x4c] == 1);
    ++fixtureQueries;
    auto bytes = static_cast<uint8_t *>(std::calloc(2, 0x260));
    std::string sender = weal::room(*chat) ? "wxid_member" : *chat;
    putMessage(bytes, *chat, "wxid_self", sender, 111, "self-owned incoming fixture with a long string");
    putMessage(bytes + 0x260, "wxid_self", *chat, "wxid_self", 112, "own sent");
    NativeVector value;
    value.begin = reinterpret_cast<uintptr_t>(bytes); value.end = value.capacity = value.begin + 2 * 0x260;
    return value;
}
void fixtureDestroyVector(NativeVector *value) {
    ++fixtureVectors;
    for (uintptr_t object = value->begin; object < value->end; object += 0x260)
        for (size_t offset : {0x18, 0x30, 0x48, 0x118, 0x148}) reinterpret_cast<std::string *>(object + offset)->~basic_string();
    std::free(reinterpret_cast<void *>(value->begin)); *value = {};
}

constexpr uint32_t intervalStart = 1800000000;
constexpr uint64_t intervalOrder = UINT64_MAX - 37;
enum IntervalBehavior { rows, anchorOnly, empty, foreign, replaced, visibleCards };
IntervalBehavior intervalBehavior = rows;
unsigned intervalCalls = 0;
uintptr_t noBodyRead = 0;
void putIntervalMessage(uint8_t *record, const std::string &from, const std::string &to, const std::string &author,
                        uint32_t created, uint64_t sortId, uint32_t local, uint32_t type, uint64_t server,
                        uint32_t subtype = 0, const std::string &body = "owned content") {
    putMessage(record, from, to, author, server, body);
    std::memcpy(record + 0xfc, &created, 4); std::memcpy(record + 0xe8, &sortId, 8);
    std::memcpy(record + 0xdc, &local, 4); std::memcpy(record + 0xc, &type, 4);
    std::memcpy(record + 0x10, &subtype, 4);
    if (type == 43 || (type == 49 && subtype == 8) || from == "wxid_other")
        noBodyRead = reinterpret_cast<uintptr_t>(record + 0x118);
}
NativeVector intervalReply(uintptr_t manager, const std::string *chat, const NativeTimeInterval *range,
                          uint32_t limit, const NativeOptions *options, const NativeHistoryPosition *cursor) {
    assert(fixtureCoroutine && !fixtureLifecycleLock && manager == reinterpret_cast<uintptr_t>(fixtureManager.data()));
    assert(range->first == intervalStart && range->last == intervalStart + 10 && limit == (intervalBehavior == visibleCards ? 8 : 2));
    assert(options->bytes[0] == 0 && options->bytes[0x4c] == 1);
    ++intervalCalls; noBodyRead = 0;
    if (intervalBehavior == replaced) fixtureCurrent = false;
    if (intervalBehavior == empty || intervalBehavior == replaced) return {};
    const size_t count = intervalBehavior == visibleCards ? 8 : intervalBehavior == rows ? 2 : 1;
    auto bytes = static_cast<uint8_t *>(std::calloc(count, 0x260));
    const bool group = weal::room(*chat);
    if (intervalBehavior == visibleCards) {
        assert(!cursor);
        const std::string member = group ? "wxid_member" : *chat;
        const std::string prefix = group ? member + ":\r\n" : "";
        struct Case { uint32_t type, subtype; const char *body; };
        const Case contents[] = {
            {49, 57, "<msg><appmsg><type>57</type><title>Reply</title><refermsg><type>1</type>"
                     "<svrid>34</svrid><displayname>Colleague</displayname><content>Quoted words</content>"
                     "</refermsg></appmsg></msg>"},
            {49, 5, "<msg><appmsg><type>5</type><title>Link title</title><des>Unreturned description</des>"
                    "<url>https://example.invalid/owned-link-token</url></appmsg></msg>"},
            {49, 6, "<msg><appmsg><type>6</type><title>sample.pdf</title><appattach><aeskey>owned-key</aeskey>"
                    "<cdnattachurl>owned-location</cdnattachurl></appattach></appmsg></msg>"},
            {49, 5, "<appmsg><type>5</type><title>broken"},
            {10000, 0, "Owned plain notice"},
            {10000, 0, "<sysmsg>owned opaque notice</sysmsg>"},
            {49, 57, "<appmsg><type>57</type><title>Second reply</title><refermsg><type>1</type>"
                     "<svrid>35</svrid><content><![CDATA[<secret>owned opaque quote</secret>]]></content></refermsg></appmsg>"},
            {49, 8, "<msg><appmsg><type>8</type><title>owned opaque sticker</title><appattach>"
                    "<emoticonmd5>0123456789abcdef0123456789abcdef</emoticonmd5></appattach></appmsg></msg>"},
        };
        for (uint32_t index = 0; index < count; ++index) {
            const auto &current = contents[index];
            putIntervalMessage(bytes + index * 0x260, *chat, "wxid_self", member,
                intervalStart + 10 - index, intervalOrder - index, 100 - index, current.type, UINT64_MAX - index,
                current.subtype, current.type == 49 ? prefix + current.body : current.body);
        }
    } else if (cursor) {
        assert(cursor->created == intervalStart + 7 && cursor->sort == intervalOrder && cursor->local == 9);
        putIntervalMessage(bytes, group ? *chat : "wxid_self", group ? "wxid_self" : *chat, "wxid_self",
                           intervalStart + 7, intervalOrder, 9, 43, 0);
        if (count == 2) putIntervalMessage(bytes + 0x260, *chat, "wxid_self", group ? "wxid_member" : *chat,
                           intervalStart + 7, intervalOrder - 1, 8, 1, 567);
    } else {
        const std::string sender = intervalBehavior == foreign ? "wxid_other" : *chat;
        putIntervalMessage(bytes, sender, "wxid_self", group ? "wxid_member" : sender,
                           intervalStart + 10, intervalOrder + 1, 10, 1, 102);
        if (count == 2) putIntervalMessage(bytes + 0x260, group ? *chat : "wxid_self", group ? "wxid_self" : *chat,
                           "wxid_self", intervalStart + 7, intervalOrder, 9, 43, 0);
    }
    const uintptr_t start = reinterpret_cast<uintptr_t>(bytes);
    return {start, start + count * 0x260, start + count * 0x260};
}
NativeVector fixtureHistoryFirst(uintptr_t manager, const std::string *chat, const NativeTimeInterval *range,
                               uint32_t limit, const NativeOptions *options) {
    return intervalReply(manager, chat, range, limit, options, nullptr);
}
NativeVector fixtureHistoryNext(uintptr_t manager, const std::string *chat, const NativeTimeInterval *range,
                               const NativeHistoryPosition *cursor, uint32_t limit, const NativeOptions *options) {
    return intervalReply(manager, chat, range, limit, options, cursor);
}

unsigned fixtureSends = 0, fixtureReceiptReads = 0, fixtureOriginalReads = 0, fixtureInfoCopies = 0;
unsigned fixtureUiDestroyed = 0, fixtureResultsDestroyed = 0, fixtureMessageDestroyed = 0, fixtureInfoDestroyed = 0;
uint32_t fixtureSendState = 1, fixtureOriginalType = 1, fixtureOriginalSubtype = 0;
bool fixtureOriginalMismatch = false, fixtureWrongRecipient = false;
std::string fixtureSendChat, fixtureSendText;
bool fixtureSendQuote = false;
void fixtureDestroyUi(uintptr_t value) {
    for (size_t offset : {0x90, 0x5a8}) reinterpret_cast<std::string *>(value + offset)->~basic_string();
    std::free(reinterpret_cast<void *>(value)); ++fixtureUiDestroyed;
}
NativePair fixtureUi() {
    auto object = reinterpret_cast<uintptr_t>(std::calloc(1, 0x5d8));
    new (reinterpret_cast<void *>(object + 0x90)) std::string();
    new (reinterpret_cast<void *>(object + 0x5a8)) std::string();
    auto pair = fixturePair(object);
    auto owner = reinterpret_cast<Owner *>(pair.owner); owner->owned = object; owner->cleanup = fixtureDestroyUi;
    return pair;
}
uintptr_t fixtureAssign(uintptr_t object, const char *bytes, size_t count) {
    reinterpret_cast<std::string *>(object)->assign(bytes, count); return object;
}
NativePair fixtureQuoteUi(const NativeInfo *info, const std::string *text, const NativeSource *source) {
    assert(fixtureCoroutine && info->bytes[0] == 0x11 && source->bytes[0] == 0x22);
    NativePair pair = fixtureUi();
    uint32_t type = 49, subtype = 57;
    std::memcpy(reinterpret_cast<void *>(pair.object + 0xe4), &type, 4);
    std::memcpy(reinterpret_cast<void *>(pair.object + 0xe8), &subtype, 4);
    fixtureAssign(pair.object + 0x5a8, text->data(), text->size());
    return pair;
}
void fixtureDestroyKey(uintptr_t key) {
    reinterpret_cast<std::string *>(key)->~basic_string();
    reinterpret_cast<std::string *>(key + 0x28)->~basic_string();
    std::free(reinterpret_cast<void *>(key));
}
NativeSendResult fixtureClientSend(uintptr_t manager, const NativePair *ui) {
    assert(fixtureCoroutine && !fixtureLifecycleLock && manager == reinterpret_cast<uintptr_t>(fixtureManager.data()));
    auto object = reinterpret_cast<const uint8_t *>(ui->object);
    uint32_t type = 0, subtype = 0;
    std::memcpy(&type, object + 0xe4, 4); std::memcpy(&subtype, object + 0xe8, 4);
    assert(type == (fixtureSendQuote ? 49u : 1u) && subtype == (fixtureSendQuote ? 57u : 0u));
    assert(*reinterpret_cast<const std::string *>(object + 0x90) == fixtureSendChat);
    assert(*reinterpret_cast<const std::string *>(object + 0x5a8) == fixtureSendText);
    ++fixtureSends;
    auto key = reinterpret_cast<uintptr_t>(std::calloc(1, 0x48));
    new (reinterpret_cast<void *>(key)) std::string(fixtureSendChat);
    new (reinterpret_cast<void *>(key + 0x28)) std::string();
    uint32_t created = 1800000000, local = 27;
    std::memcpy(reinterpret_cast<void *>(key + 0x18), &created, 4);
    std::memcpy(reinterpret_cast<void *>(key + 0x1c), &local, 4);
    *reinterpret_cast<uint8_t *>(key + 0x40) = 1;
    NativePair pair = fixturePair(key);
    auto owner = reinterpret_cast<Owner *>(pair.owner); owner->owned = key; owner->cleanup = fixtureDestroyKey;
    NativeSendResult result;
    new (result.bytes + 8) std::string();
    std::memcpy(result.bytes + 0x20, &pair, sizeof(pair));
    return result;
}
void fixtureDestroyResult(NativeSendResult *value) {
    reinterpret_cast<std::string *>(value->bytes + 8)->~basic_string();
    NativePair pair; std::memcpy(&pair.object, value->bytes + 0x20, 8); std::memcpy(&pair.owner, value->bytes + 0x28, 8);
    HeldPair owner; owner.take(pair, runtime); ++fixtureResultsDestroyed;
}
NativeMessage fixtureLocal(uintptr_t manager, const std::string *chat, uint32_t local, uint32_t created) {
    assert(fixtureCoroutine && manager == reinterpret_cast<uintptr_t>(fixtureManager.data()));
    assert(*chat == fixtureSendChat && local == 27 && created == 1800000000);
    ++fixtureReceiptReads;
    NativeMessage value;
    putMessage(value.bytes, "wxid_self", fixtureWrongRecipient ? "wxid_different" : *chat, "wxid_self",
        fixtureSendState == 2 ? 18446744073709550000ULL : 0, "self-owned outgoing fixture");
    uint32_t type = fixtureSendQuote ? 49 : 1, subtype = fixtureSendQuote ? 57 : 0;
    std::memcpy(value.bytes + 0xc, &type, 4); std::memcpy(value.bytes + 0x10, &subtype, 4);
    std::memcpy(value.bytes + 0xdc, &local, 4); std::memcpy(value.bytes + 0x100, &fixtureSendState, 4);
    value.bytes[0x260] = 1; return value;
}
NativeMessage fixtureOriginal(uintptr_t manager, const std::string *chat, uint64_t server, uint32_t flag) {
    assert(fixtureCoroutine && manager == reinterpret_cast<uintptr_t>(fixtureManager.data()));
    assert(*chat == fixtureSendChat && server == 110 && !flag); ++fixtureOriginalReads;
    NativeMessage value;
    putMessage(value.bytes, *chat, "wxid_self", weal::room(*chat) ? "wxid_member" : *chat,
        fixtureOriginalMismatch ? 109 : server, "owned quoted source");
    std::memcpy(value.bytes + 0xc, &fixtureOriginalType, 4); std::memcpy(value.bytes + 0x10, &fixtureOriginalSubtype, 4);
    value.bytes[0x260] = 1; return value;
}
void fixtureDestroyMessage(uintptr_t object) {
    for (size_t offset : {0x18, 0x30, 0x48, 0x118, 0x148}) reinterpret_cast<std::string *>(object + offset)->~basic_string();
    ++fixtureMessageDestroyed;
}
NativeInfo fixtureInfo(uintptr_t object) {
    uint64_t server = 0; std::memcpy(&server, reinterpret_cast<void *>(object + 0xe0), 8); assert(server == 110);
    ++fixtureInfoCopies; NativeInfo value; value.bytes[0] = 0x11; return value;
}
void fixtureDestroyInfo(NativeInfo *value) { assert(value->bytes[0] == 0x11); ++fixtureInfoDestroyed; }
void fixtureSource(NativeSource *value) { value->bytes[0] = 0x22; }
void fixtureDestroySource(NativeSource *value) { assert(value->bytes[0] == 0x22); }

void finishPending(bool run) {
    assert(fixturePending.size() == 1);
    NativePair pending = fixturePending.front(); fixturePending.clear();
    auto owner = reinterpret_cast<Owner *>(pending.owner);
    assert(owner->strong == 0);
    if (run) { fixtureCoroutine = true; invoke(owner->closure); fixtureCoroutine = false; }
    HeldPair lifetime; lifetime.take(pending, runtime);
}
void drain(bool *finished) {
    NSDate *end = [NSDate dateWithTimeIntervalSinceNow:2];
    while (!*finished && [end timeIntervalSinceNow] > 0)
        [[NSRunLoop mainRunLoop] runMode:NSDefaultRunLoopMode beforeDate:[NSDate dateWithTimeIntervalSinceNow:0.01]];
    assert(*finished);
}
}

bool wealWithNativeLogin(NSDictionary *scope, void (^operation)(uintptr_t, uintptr_t)) {
    assert([scope[@"self_id"] isEqual:@"wxid_self"] && !fixtureLifecycleLock);
    if (!fixtureCurrent) return false;
    fixtureLifecycleLock = true;
    operation(fixtureBase, reinterpret_cast<uintptr_t>(fixtureRoot.data()));
    fixtureLifecycleLock = false;
    return fixtureCurrent;
}
bool wealWithNativeCallbackLogin(NSDictionary *scope, void (^operation)(uintptr_t)) {
    assert([scope[@"self_id"] isEqual:@"wxid_self"]);
    if (fixtureLifecycleLock || !fixtureCurrent) return false;
    operation(fixtureBase); return true;
}
int wealReadOwnCaptureBytes(void *, uint64_t address, void *output, size_t count) {
    assert(address && address != noBodyRead); std::memcpy(output, reinterpret_cast<void *>(address), count); return 1;
}

int main() {
    @autoreleasepool {
        static_assert(sizeof(std::string) == 24);
        runtime.base = fixtureBase;
        runtime.scheduler = fixtureGetScheduler; runtime.context = fixtureGetContext;
        runtime.registry = fixtureGetRegistry; runtime.manager = fixtureGetManager;
        runtime.schedule = fixtureSchedule; runtime.releaseWeak = fixtureWeak;
        runtime.options = fixtureOptions; runtime.around = fixtureAround; runtime.destroyVector = fixtureDestroyVector;
        fixtureScheduler[2] = reinterpret_cast<uintptr_t>(fixtureCoScope.data());
        runtime.textObject = fixtureUi; runtime.quoteObject = fixtureQuoteUi; runtime.assignString = fixtureAssign;
        runtime.send = fixtureClientSend; runtime.destroySendResult = fixtureDestroyResult;
        runtime.byLocal = fixtureLocal; runtime.byServer = fixtureOriginal; runtime.destroyMessage = fixtureDestroyMessage;
        runtime.messageInfo = fixtureInfo; runtime.destroyInfo = fixtureDestroyInfo;
        runtime.source = fixtureSource; runtime.destroySource = fixtureDestroySource;
        prepared = true; storedSendPrepared = true;
        assert(wealNativeMessageStoreAvailable() && wealNativeStoredSendAvailable());
        NSDictionary *scope = @{@"self_id":@"wxid_self", @"login_session_id":@"1e90d4f3-26b3-42be-8990-5060898b1d32",
            @"desktop_instance":@{@"pid":@1, @"started_us":@1}};
        for (NSString *chat in @[@"wxid_peer", @"12345@chatroom"]) {
            __block bool done = false;
            __block NSDictionary *page = nil;
            assert(wealReadNativeHistoryPage(scope, chat, 110, 0, 2, ^(id value, NSString *error) {
                assert([NSThread isMainThread] && !error); page = value; ++fixtureCalls; done = true;
            }));
            assert(!done && fixturePending.size() == 1);
            finishPending(true); drain(&done);
            assert([page[@"messages"] count] == 2 && [page[@"native_count"] unsignedIntValue] == 2);
            assert([page[@"messages"][0][@"direction"] isEqual:@"incoming"]);
            assert([page[@"messages"][1][@"direction"] isEqual:@"outgoing"]);
            assert([page[@"messages"][1][@"server_id"] isEqual:@"112"]);
        }
        for (unsigned scenario = 0; scenario != 3; ++scenario) {
            __block bool done = false;
            __block unsigned bodyCalls = 0;
            assert(wealScheduleNativeAccountJob(scope, ^id(WEALNativeAccountContext *context) {
                assert(fixtureCoroutine && !fixtureLifecycleLock && [context isCurrent]);
                ++bodyCalls;
                if (scenario == 2) throw std::runtime_error("owned fixture exception");
                return @YES;
            }, ^(id value, NSString *error) {
                assert(!value && error);
                NSString *expected = scenario == 0 ? @"login_changed" : scenario == 1 ? @"native_job_cancelled" : @"native_job_failed";
                assert([error isEqual:expected]); ++fixtureCalls; done = true;
            }));
            if (scenario == 0) fixtureCurrent = false;
            finishPending(scenario != 1); drain(&done);
            assert(bodyCalls == (scenario == 2 ? 1 : 0));
            fixtureCurrent = true;
        }
        assert(!wealReadNativeHistoryPage(scope, @"wxid_peer", 0, 0, 2, ^(id, NSString *) { abort(); }));

        for (NSString *chat in @[@"wxid_peer", @"12345@chatroom"]) {
            for (unsigned kind = 0; kind < 8; ++kind) {
                fixtureSendChat = chat.UTF8String; fixtureSendText = "self-owned send and quote payload"; fixtureSendQuote = kind != 0;
                constexpr uint32_t types[] = {1, 1, 3, 34, 43, 47, 49, 49};
                fixtureOriginalType = types[kind]; fixtureOriginalSubtype = kind == 6 ? 6 : kind == 7 ? 57 : 0;
                NSMutableDictionary *quote = [@{@"server_id":@"110", @"conversation":chat,
                    @"author":weal::room(fixtureSendChat) ? @"wxid_member" : chat,
                    @"type":decimalString(fixtureOriginalType), @"created_at":@1800000000} mutableCopy];
                if (kind == 6) quote[@"media_kind"] = @"file";
                if (kind == 7 && weal::person(fixtureSendChat)) quote[@"app_subtype"] = @57;
                __block bool done = false; __block NSDictionary *key = nil;
                assert(wealSubmitNativeStoredMessage(scope, chat, @(fixtureSendText.c_str()), kind ? quote : nil, ^(id value, NSString *error) {
                    assert(!error && value); key = value; done = true;
                }));
                finishPending(true); drain(&done);
                assert([key[@"local_id"] isEqual:@"27"] && [key[@"native_id"] isEqual:decimalString((uint64_t(1800000000) << 32) | 27)]);
                for (uint32_t state : {1u, 2u, 5u}) {
                    done = false; fixtureSendState = state;
                    assert(wealReadNativeStoredSendReceipt(scope, key, ^(id value, NSString *error) {
                        assert(!error && value);
                        assert([value[@"state"] isEqual:state == 1 ? @"native_queued" : state == 2 ? @"server_accepted" : @"native_failed"]);
                        if (state == 2) assert([value[@"server_id"] isEqual:@"18446744073709550000"]);
                        else assert(!value[@"server_id"]);
                        done = true;
                    }));
                    finishPending(true); drain(&done);
                }
                done = false; fixtureWrongRecipient = true;
                assert(wealReadNativeStoredSendReceipt(scope, key, ^(id value, NSString *error) {
                    assert(!value && error); done = true;
                }));
                finishPending(true); drain(&done); fixtureWrongRecipient = false;
            }
        }
        fixtureOriginalMismatch = true;
        __block bool rejected = false;
        assert(wealSubmitNativeStoredMessage(scope, @"12345@chatroom", @"must not submit", @{
            @"server_id":@"110", @"conversation":@"12345@chatroom", @"author":@"wxid_member", @"type":@"49"},
            ^(id value, NSString *error) { assert(!value && error); rejected = true; }));
        finishPending(true); drain(&rejected);
        assert(fixtureSends == 16 && fixtureOriginalReads == 15 && fixtureInfoCopies == 14 && fixtureInfoDestroyed == 14);
        assert(fixtureUiDestroyed == 16 && fixtureResultsDestroyed == 16 && fixtureReceiptReads == 64 && fixtureMessageDestroyed == 79);
        fixtureCoScope[8 + 0xd1] = 1;
        assert(!wealScheduleNativeAccountJob(scope, ^id(WEALNativeAccountContext *) { abort(); }, ^(id, NSString *) { abort(); }));
        assert(fixtureQueries == 2 && fixtureVectors == 2 && fixtureCalls == 5 && fixturePending.empty());
        puts("native scheduler/history and stored send: lifecycle, 16 text/quote submissions, 64 receipt states/bindings, ownership passed");

        assert(!wealNativeHistoryIntervalAvailable());
        runtime.historyFirst = fixtureHistoryFirst; runtime.historyNext = fixtureHistoryNext;
        historyIntervalPrepared = true;
        fixtureCoScope[8 + 0xd1] = 0;
        auto submitInterval = ^NSDictionary *(NSString *chat, NSDictionary *cursor, NSString *errorCode) {
            __block bool done = false;
            __block NSDictionary *page = nil;
            assert(wealReadNativeHistoryIntervalPage(scope, chat, intervalStart, intervalStart + 11,
                intervalBehavior == visibleCards ? 8 : 2, cursor,
                ^(id result, NSString *error) {
                    assert(errorCode ? [error isEqual:errorCode] && !result : !error && result);
                    page = result; done = true;
                }));
            assert(!done && fixturePending.size() == 1);
            finishPending(true); drain(&done);
            noBodyRead = 0;
            return page;
        };
        NSDictionary *cursor = nil;
        for (NSString *chat in @[@"wxid_peer", @"12345@chatroom"]) {
            intervalBehavior = rows;
            NSDictionary *first = submitInterval(chat, nil, nil);
            assert([first[@"complete"] isEqual:@NO] && [first[@"scope"] isEqual:scope] &&
                   [first[@"conversation"] isEqual:chat] && [first[@"native_count"] isEqual:@2] &&
                   [first[@"from_s"] isEqual:@(intervalStart)] && [first[@"to_s"] isEqual:@(intervalStart + 11)]);
            NSArray *entries = first[@"messages"];
            assert([entries count] == 2 && [entries[0][@"content"] isEqual:@"owned content"]);
            assert([entries[1][@"direction"] isEqual:@"outgoing"] && [entries[1][@"native_type"] isEqual:@43] &&
                   [entries[1][@"chat_user"] isEqual:@"wxid_self"] && [entries[1][@"content_omitted"] isEqual:@YES] &&
                   !entries[1][@"content"] && !entries[1][@"server_id"]);
            cursor = first[@"next"];
            assert([cursor[@"created_at"] isEqual:@(intervalStart + 7)] && [cursor[@"local_id"] isEqual:@9] &&
                   [cursor[@"sort_id"] isEqual:@"18446744073709551578"]);
            NSDictionary *page = submitInterval(chat, cursor, nil);
            assert([page[@"native_count"] isEqual:@2] && [page[@"messages"] count] == 1 &&
                   [page[@"next"][@"local_id"] isEqual:@8] && [page[@"messages"][0][@"server_id"] isEqual:@"567"]);
            if (weal::room(weal::identifierBytes(chat))) assert([page[@"messages"][0][@"chat_user"] isEqual:@"wxid_member"]);
        }
        intervalBehavior = anchorOnly;
        NSDictionary *same = submitInterval(@"wxid_peer", cursor, nil);
        assert([same[@"native_count"] isEqual:@1] && [same[@"messages"] count] == 0 &&
               same[@"next"] == NSNull.null && [same[@"complete"] isEqual:@NO]);
        intervalBehavior = empty;
        NSDictionary *noRows = submitInterval(@"wxid_peer", nil, nil);
        assert([noRows[@"native_count"] isEqual:@0] && noRows[@"next"] == NSNull.null && [noRows[@"complete"] isEqual:@NO]);
        intervalBehavior = foreign;
        assert(!submitInterval(@"wxid_peer", nil, @"native_result_unavailable"));
        intervalBehavior = replaced;
        assert(!submitInterval(@"wxid_peer", nil, @"login_changed"));
        fixtureCurrent = true;
        assert(!wealReadNativeHistoryIntervalPage(scope, @"wxid_peer", intervalStart, intervalStart + 11, 2,
            @{@"created_at":@(intervalStart + 7), @"sort_id":@"18446744073709551616", @"local_id":@9},
            ^(id, NSString *) { abort(); }));
        assert(!wealReadNativeHistoryIntervalPage(scope, @"wxid_self", intervalStart, intervalStart + 11, 2, nil,
            ^(id, NSString *) { abort(); }));
        assert(intervalCalls == 8 && fixtureVectors == 10 && fixturePending.empty());
        puts("native history interval: 8 owned page calls, exact cursor, privacy, and cleanup passed");
        intervalBehavior = visibleCards;
        for (NSString *chat in @[@"wxid_peer", @"12345@chatroom"]) {
            NSDictionary *page = submitInterval(chat, nil, nil);
            NSArray *items = page[@"messages"];
            assert(items.count == 8 && [page[@"native_count"] isEqual:@8] && [page[@"complete"] isEqual:@NO]);
            assert([items[0][@"content"] isEqual:@"Reply\nColleague：Quoted words"]);
            assert([items[1][@"content"] isEqual:@"Link title"] && [items[2][@"content"] isEqual:@"sample.pdf"]);
            assert([items[4][@"content"] isEqual:@"Owned plain notice"] && [items[6][@"content"] isEqual:@"Second reply"]);
            for (const NSUInteger index : {3, 5, 7})
                assert(!items[index][@"content"] && [items[index][@"content_omitted"] isEqual:@YES]);
            assert([items[7][@"native_subtype"] isEqual:@8] && [page[@"next"][@"local_id"] isEqual:@93]);
            NSData *json = [NSJSONSerialization dataWithJSONObject:page options:0 error:nullptr];
            NSString *wire = [[NSString alloc] initWithData:json encoding:NSUTF8StringEncoding];
            for (NSString *marker in @[@"<appmsg",@"<sysmsg",@"owned-link-token",@"owned-key",@"owned-location",
                                      @"owned opaque",@"0123456789abcdef0123456789abcdef",@"Unreturned description"])
                assert(![wire containsString:marker]);
        }
        assert(intervalCalls == 10 && fixtureVectors == 12 && fixturePending.empty());
        puts("native history visible cards: private and group pages pass, 16 retained rows and no credential data");

        // The 270688 adapter deliberately prepares only the common scheduler
        // and complete client send. Its unreviewed history entry points stay off.
        runtime.build = weal::capture::Build::v270688;
        runtime.options = nullptr; runtime.around = nullptr; runtime.destroyVector = nullptr;
        runtime.historyFirst = nullptr; runtime.historyNext = nullptr; historyIntervalPrepared = false;
        assert(!wealNativeMessageStoreAvailable() && !wealNativeHistoryIntervalAvailable() && wealNativeStoredSendAvailable());
        assert(!wealReadNativeHistoryPage(scope, @"wxid_peer", 110, 0, 2, ^(id, NSString *) { abort(); }));
        assert(!wealReadNativeHistoryIntervalPage(scope, @"wxid_peer", intervalStart, intervalStart + 11, 2, nil,
            ^(id, NSString *) { abort(); }));
        const auto sendBefore = fixtureSends, receiptBefore = fixtureReceiptReads;
        const auto uiBefore = fixtureUiDestroyed, resultBefore = fixtureResultsDestroyed;
        fixtureOriginalMismatch = false; fixtureOriginalType = 1; fixtureOriginalSubtype = 0;
        for (NSString *chat in @[@"wxid_peer", @"12345@chatroom"]) for (bool quoted : {false, true}) {
            fixtureSendChat = chat.UTF8String; fixtureSendText = "owned 270688 full send"; fixtureSendQuote = quoted;
            NSDictionary *quote = quoted ? @{@"server_id":@"110", @"conversation":chat,
                @"author":weal::room(fixtureSendChat) ? @"wxid_member" : chat, @"type":@"1", @"created_at":@1800000000} : nil;
            __block bool done = false; __block NSDictionary *key = nil;
            assert(wealSubmitNativeStoredMessage(scope, chat, @(fixtureSendText.c_str()), quote, ^(id value, NSString *error) {
                assert(!error && value); key = value; done = true;
            }));
            finishPending(true); drain(&done);
            assert([key[@"source"] isEqual:@"native_message_manager_270688"] && [key[@"local_id"] isEqual:@"27"]);
            for (uint32_t state : {1u, 2u, 5u}) {
                fixtureSendState = state; done = false;
                assert(wealReadNativeStoredSendReceipt(scope, key, ^(id value, NSString *error) {
                    assert(!error && [value[@"state"] isEqual:state == 1 ? @"native_queued" : state == 2 ? @"server_accepted" : @"native_failed"]);
                    if (state == 2) assert([value[@"server_id"] isEqual:@"18446744073709550000"]);
                    done = true;
                }));
                finishPending(true); drain(&done);
            }
        }
        assert(fixtureSends == sendBefore + 4 && fixtureReceiptReads == receiptBefore + 12 &&
               fixtureUiDestroyed == uiBefore + 4 && fixtureResultsDestroyed == resultBefore + 4 && fixturePending.empty());
        puts("270688 stored send: 4 private/group text/quote submissions, 12 receipt states, ownership; history stays disabled");
    }
}
