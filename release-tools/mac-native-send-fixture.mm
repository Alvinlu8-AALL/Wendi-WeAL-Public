// Own synthetic memory only. Including the implementation allows exercising
// its callback ABI/decoder without exposing a production test or injection API.
#import "../weal/native/macos/capture/native_sender.mm"
#include <cstdio>
#include <cstdlib>
#include <functional>

namespace {
std::vector<std::pair<uintptr_t, size_t>> regions;
unsigned checks = 0;
void expect(bool condition, const char *name) {
    if (!condition) { std::fprintf(stderr, "FAILED: %s\n", name); std::exit(1); }
    ++checks;
}
template<class T> void own(T &object) { regions.emplace_back(reinterpret_cast<uintptr_t>(&object), sizeof(object)); }
void ownString(std::string &value) { own(value); regions.emplace_back(reinterpret_cast<uintptr_t>(value.data()), value.size() + 1); }
}
int wealReadOwnCaptureBytes(void *, uint64_t address, void *output, size_t count) {
    for (const auto &region : regions) {
        if (address >= region.first && address - region.first <= region.second && count <= region.second - (address - region.first)) {
            std::memcpy(output, reinterpret_cast<void *>(address), count); return 1;
        }
    }
    return 0;
}

namespace {
NSDictionary *fixtureStoredScope = nil, *fixtureStoredQuote = nil;
WEALNativeAccountJobCompletion fixtureStoredCompletion = nil, fixtureReceiptCompletion = nil;
bool fixtureStoredReady = false;
unsigned fixtureStoredCalls = 0, fixtureReceiptCalls = 0;
}
NSDictionary *wealNativeLoginSnapshot(void) { return fixtureStoredScope; }
bool wealNativeStoredSendAvailable(void) { return fixtureStoredReady; }
bool wealSubmitNativeStoredMessage(NSDictionary *scope, NSString *chat, NSString *text, NSDictionary *quote,
    WEALNativeAccountJobCompletion done) {
    expect(fixtureStoredReady && [scope isEqual:fixtureStoredScope] && [chat isEqual:@"wxid_fixture_friend"] && text.length,
        "stored send receives approved scope and text");
    ++fixtureStoredCalls; fixtureStoredQuote = quote; fixtureStoredCompletion = [done copy]; return true;
}
bool wealReadNativeStoredSendReceipt(NSDictionary *scope, NSDictionary *key, WEALNativeAccountJobCompletion done) {
    expect([scope isEqual:fixtureStoredScope] && [key[@"conversation"] isEqual:@"wxid_fixture_friend"],
        "stored receipt checks only returned local key");
    ++fixtureReceiptCalls; fixtureReceiptCompletion = [done copy]; return true;
}
bool wealWithNativeLogin(NSDictionary *, void (^)(uintptr_t, uintptr_t)) { std::abort(); }

@interface FixtureSender : NSObject <WEALCaptureNativeSender>
@property NSDictionary *last;
@property NSString *nativeID;
@property NSDictionary *receiptResult;
@end
@implementation FixtureSender
- (NSDictionary *)capabilities { return @{@"text":@YES, @"quote":@YES, @"private_quote_cards":@YES,
    @"quote_media_kinds":@[@"image", @"voice", @"video", @"emoticon", @"file"]}; }
- (BOOL)requiresCapturedQuoteText { return YES; }
- (NSDictionary *)submit:(NSDictionary *)command {
    self.last = command; return @{@"state":@"native_queued", @"native_id":self.nativeID};
}
- (NSDictionary *)receipt:(NSDictionary *)command {
    (void)command; return self.receiptResult;
}
@end

int main(int argc, char **argv) { @autoreleasepool {
#if defined(__arm64__)
    using namespace weal::outbound270390;
    expect(stringABI(), "Apple string ABI");
    // A compiler-generated std::function reader provides an independent ABI
    // caller for the explicit bridge, including copy, RTTI and destruction.
    expect(sizeof(std::function<bool(void *, int, int)>) == sizeof(Function), "fixture callable size");
    constexpr uintptr_t base = 0x100000000ULL;
    Object<0xe0> task; Object<0x20> baseResponse; Object<0x38> item; Object<0x18> recipient;
    uintptr_t array[] = {reinterpret_cast<uintptr_t>(&item)};
    std::string chat = "wxid_fixture_friend", text = "fixture", self = "wxid_fixture_self";
    std::string client = "9e90d4f3-26b3-42be-8990-5060898b1d32";
    own(task); own(baseResponse); own(item); own(recipient); own(array); ownString(chat); ownString(client);
    auto fresh = [&](NSString *quoted = nil, weal::capture::Build build = weal::capture::Build::v270390) {
        auto r = std::make_shared<Record>(); r->base = base; r->chat = @(chat.c_str()); r->clientNumber = 123;
        r->profile = weal::outbound::forBuild(build);
        NSMutableDictionary *binding = [@{@"task_id":NSUUID.UUID.UUIDString.lowercaseString, @"conversation_id":r->chat} mutableCopy];
        if (quoted) binding[@"quoted_server_id"] = quoted;
        r->binding = [binding copy];
        r->ledger = [WEALTaskLedger new];
        expect([r->ledger reserve:r->binding[@"task_id"] binding:r->binding], "owned ledger reservation");
        return r;
    };
    auto record = fresh();
    task.table(base, 0x96e04f0); task.set<uint32_t>(8, 41);
    task.set<uintptr_t>(0xa8, base + 0x977ea58); task.pointer(0xb0, &baseResponse);
    task.pointer(0xb8, array); task.set<uint32_t>(0xc0, 1); task.set<uint32_t>(0xd0, 1); task.set<uint32_t>(0xd8, 3);
    baseResponse.table(base, 0x977e7e8); baseResponse.set<uint32_t>(0x18, 1);
    item.table(base, 0x977e9e0); item.pointer(8, &recipient); item.set<uint32_t>(0x18, 123);
    item.set<uint64_t>(0x28, UINT64_MAX - 1); item.set<uint32_t>(0x34, 0x8b);
    recipient.table(base, 0x97b31c8); recipient.pointer(8, &chat);
    {
        Function bridge(record);
        std::function<bool(void *, int, int)> real;
        // Take ownership of the bridge's heap object; only the fixture's own
        // libc++ sees these bytes. No vendor function is executed.
        std::memcpy(static_cast<void *>(&real), &bridge, sizeof(real)); bridge.object = nullptr;
        expect(real.target_type() == typeid(Callback), "callback RTTI slot");
        auto copy = real;
        expect(copy.target<Callback>() != nullptr, "callback copy and target slot");
        expect(copy(&task, 0, 0), "callback invoke references");
    }
    expect(record.use_count() == 1, "callback ownership released");
    expect([evidence(record)[@"server_id"] isEqual:@"18446744073709551614"], "full-width server receipt");
    completed(record, reinterpret_cast<uintptr_t>(&task), 1, -5);
    expect([evidence(record)[@"state"] isEqual:@"conflict"], "contradictory completion invalidates success");
    auto wrongClient = fresh(); item.set<uint32_t>(0x18, 124);
    completed(wrongClient, reinterpret_cast<uintptr_t>(&task), 0, 0);
    expect(!wrongClient->serverID, "wrong client ID never accepted"); item.set<uint32_t>(0x18, 123);
    auto wrongChat = fresh(); wrongChat->chat = @"wxid_other";
    completed(wrongChat, reinterpret_cast<uintptr_t>(&task), 0, 0);
    expect(!wrongChat->serverID, "wrong destination never accepted");
    auto negative = fresh(); item.set<int32_t>(0x10, -7);
    completed(negative, reinterpret_cast<uintptr_t>(&task), 0, 0);
    NSDictionary *failed = @{@"state":@"native_failed", @"native_id":@"41"};
    expect(negative->completed && [evidence(negative) isEqual:failed], "per-message failure has its exact native ID");
    expect([[negative->ledger task:negative->binding[@"task_id"]][@"receipt"] isEqual:failed], "failure persisted");
    item.set<int32_t>(0x10, 0);
    auto transportFailed = fresh(); completed(transportFailed, reinterpret_cast<uintptr_t>(&task), 1, -5);
    expect([evidence(transportFailed) isEqual:failed], "terminal transport error is no longer queued");
    auto missing = fresh(); task.set<uint32_t>(0xd0, 2);
    completed(missing, reinterpret_cast<uintptr_t>(&task), 0, 0);
    expect(!missing->serverID, "ambiguous batch never accepted"); task.set<uint32_t>(0xd0, 1);
    auto unregistered = fresh(); completed(unregistered, 0x12345000, 0, 0);
    expect(unregistered->conflict, "unreadable task never dereferenced");

    Object<0x148> quoteTask; own(quoteTask);
    quoteTask.table(base, 0x96de768); quoteTask.set<uint32_t>(8, 42);
    quoteTask.set<uintptr_t>(0xe0, base + 0x97ca250); quoteTask.pointer(0xe8, &baseResponse);
    quoteTask.pointer(0x100, &chat); quoteTask.pointer(0x108, &client);
    quoteTask.set<uint64_t>(0x118, UINT64_MAX - 2); quoteTask.set<uint32_t>(0x144, 0x129);
    auto qr = fresh(@"55"); qr->quote = true; qr->clientString = @(client.c_str());
    completed(qr, reinterpret_cast<uintptr_t>(&quoteTask), 0, 0);
    expect([evidence(qr)[@"server_id"] isEqual:@"18446744073709551613"], "quote server receipt");
    auto noEcho = fresh(@"18446744073709551613"); noEcho->quote = true; noEcho->clientString = @(client.c_str());
    completed(noEcho, reinterpret_cast<uintptr_t>(&quoteTask), 0, 0);
    expect(!noEcho->serverID, "quoted ID cannot stand in for sent ID");

    // These offsets come from each image's native constructors, independently
    // of the production response-offset selection. The new task has an extra
    // word before its request; reading the old response location must not work.
    struct VersionCase { weal::capture::Build build; size_t textResponse, quoteResponse; };
    const VersionCase versions[] = {
        {weal::capture::Build::v270390, 0xa8, 0xe0},
        {weal::capture::Build::v270604, 0xa8, 0xe0},
        {weal::capture::Build::v270645, 0xb0, 0xe8}};
    for (const auto &version : versions) {
        const auto *profile = weal::outbound::forBuild(version.build);
        expect(profile != nullptr, "reviewed sending build exists");
        const auto &tables = profile->tables;
        Object<0xe8> nativeText; Object<0x150> nativeQuote;
        Object<0x20> nativeBase; Object<0x38> nativeItem; Object<0x18> nativeTo;
        uintptr_t items[] = {reinterpret_cast<uintptr_t>(&nativeItem)};
        own(nativeText); own(nativeQuote); own(nativeBase); own(nativeItem); own(nativeTo); own(items);
        nativeBase.table(base, tables.baseResponse); nativeBase.set<uint32_t>(0x18, 1);
        nativeTo.table(base, tables.recipient); nativeTo.pointer(8, &chat);
        nativeItem.table(base, tables.textResult); nativeItem.pointer(8, &nativeTo);
        nativeItem.set<uint32_t>(0x18, 123); nativeItem.set<uint32_t>(0x34, 0x8b);
        nativeItem.set<uint64_t>(0x28, UINT64_MAX - 3);
        nativeText.table(base, tables.textTask); nativeText.set<uint32_t>(8, 81);
        size_t offset = version.textResponse;
        nativeText.set<uintptr_t>(offset, base + tables.textResponse);
        nativeText.pointer(offset + 8, &nativeBase); nativeText.pointer(offset + 0x10, items);
        nativeText.set<uint32_t>(offset + 0x18, 1); nativeText.set<uint32_t>(offset + 0x28, 1);
        nativeText.set<uint32_t>(offset + 0x30, 3);
        auto textReceipt = fresh(nil, version.build);
        completed(textReceipt, reinterpret_cast<uintptr_t>(&nativeText), 0, 0);
        expect([evidence(textReceipt)[@"server_id"] isEqual:@"18446744073709551612"], "versioned text response location");
        auto failureReceipt = fresh(nil, version.build);
        completed(failureReceipt, reinterpret_cast<uintptr_t>(&nativeText), 1, -5);
        expect([evidence(failureReceipt)[@"state"] isEqual:@"native_failed"], "versioned terminal failure");

        nativeQuote.table(base, tables.quoteTask); nativeQuote.set<uint32_t>(8, 82);
        offset = version.quoteResponse;
        nativeQuote.set<uintptr_t>(offset, base + tables.quoteResponse);
        nativeQuote.pointer(offset + 8, &nativeBase); nativeQuote.pointer(offset + 0x20, &chat);
        nativeQuote.pointer(offset + 0x28, &client); nativeQuote.set<uint64_t>(offset + 0x38, UINT64_MAX - 4);
        nativeQuote.set<uint32_t>(offset + 0x64, 0x129);
        auto quoteReceipt = fresh(@"55", version.build);
        quoteReceipt->quote = true; quoteReceipt->clientString = @(client.c_str());
        completed(quoteReceipt, reinterpret_cast<uintptr_t>(&nativeQuote), 0, 0);
        expect([evidence(quoteReceipt)[@"server_id"] isEqual:@"18446744073709551611"], "versioned quote response location");
    }
    Parameters270645 parameterStorage;
    uint64_t extendedTail = UINT64_MAX;
    std::memcpy(&extendedTail, reinterpret_cast<const uint8_t *>(&parameterStorage) + 36, sizeof(extendedTail));
    expect(extendedTail == 0 && parameterStorage.common.urlOverride.empty(), "extended submission keeps native defaults and old prefix");

    NSDictionary *scope = @{@"self_id":@"wxid_fixture_self", @"desktop_instance":@{@"pid":@1, @"started_us":@1},
        @"login_session_id":@"1e90d4f3-26b3-42be-8990-5060898b1d32"};
    FixtureSender *sender = [FixtureSender new];
    sender.nativeID = @"101";
    sender.receiptResult = @{@"state":@"server_accepted", @"native_id":@"101", @"server_id":@"900"};
    WEALCaptureSendGate *gate = [[WEALCaptureSendGate alloc] initWithSender:sender snapshot:^{ return scope; }];
    NSMutableDictionary *event = [scope mutableCopy];
    [event addEntriesFromDictionary:@{@"post_type":@"message", @"message_type":@"group", @"group_id":@"123@chatroom",
        @"target_id":@"123@chatroom", @"user_id":@"wxid_fixture_friend", @"message_id":@"55",
        @"message":@[@{@"type":@"text", @"data":@{@"text":@"wxid_fixture_friend:\nwxid_nested:\n<hello> & 😀"}}]}];
    [gate rememberIncoming:event scope:scope retainQuoteText:YES];
    NSMutableDictionary *command = [scope mutableCopy];
    [command addEntriesFromDictionary:@{@"task_id":NSUUID.UUID.UUIDString.lowercaseString,
        @"conversation_id":@"123@chatroom", @"text":@"reply <&>", @"server_id":@"55"}];
    NSDictionary *result = [gate submit:command scope:scope quote:YES];
    expect([result[@"receipt"][@"state"] isEqual:@"native_queued"], "scoped quote supplies original");
    expect([sender.last[@"captured_quote"][@"text"] isEqual:@"wxid_nested:\n<hello> & 😀"], "group envelope stripped once");
    NSString *xml = quoteXML(sender.last);
    expect([xml containsString:@"<svrid>55</svrid>"] && [xml containsString:@"&lt;hello&gt; &amp; 😀"], "quote ID and escaped exact original");
    NSMutableDictionary *wrongOriginal = [sender.last mutableCopy];
    wrongOriginal[@"server_id"] = @"56";
    expect(quoteXML(wrongOriginal) == nil, "quote mismatched original rejected");
    result = [gate receipt:command scope:scope conversations:[NSSet setWithObject:@"123@chatroom"]];
    expect([result[@"receipt"][@"state"] isEqual:@"server_accepted"], "gate accepts matching server receipt");
    sender.receiptResult = @{@"state":@"conflict"};
    result = [gate receipt:command scope:scope conversations:[NSSet setWithObject:@"123@chatroom"]];
    expect(result[@"receipt"] == NSNull.null, "gate revokes contradictory prior evidence");
    command[@"task_id"] = NSUUID.UUID.UUIDString.lowercaseString;
    sender.nativeID = @"18446744073709551614";
    result = [gate submit:command scope:scope quote:YES];
    expect([result[@"receipt"][@"state"] isEqual:@"native_queued"], "second exact task starts queued");
    sender.receiptResult = @{@"state":@"native_failed", @"native_id":sender.nativeID};
    NSSet *allowed = [NSSet setWithObject:@"123@chatroom"];
    result = [gate receipt:command scope:scope conversations:allowed];
    NSDictionary *terminal = result[@"receipt"];
    expect([terminal[@"state"] isEqual:@"native_failed"] && [terminal[@"native_id"] isEqual:sender.nativeID] &&
        [terminal[@"task_id"] isEqual:command[@"task_id"]] && [terminal[@"quoted_server_id"] isEqual:@"55"] &&
        !terminal[@"server_id"], "gate retains terminal evidence with immutable quote binding");
    sender.receiptResult = @{@"state":@"native_queued", @"native_id":sender.nativeID};
    result = [gate receipt:command scope:scope conversations:allowed];
    expect([result[@"receipt"] isEqual:terminal], "queued observation cannot replace a terminal failure");
    sender.receiptResult = @{@"state":@"server_accepted", @"native_id":sender.nativeID, @"server_id":@"901"};
    result = [gate receipt:command scope:scope conversations:allowed];
    expect(result[@"receipt"] == NSNull.null, "contradictory terminal observations cannot establish success");
    [gate clearQuoteOriginals]; command[@"task_id"] = NSUUID.UUID.UUIDString.lowercaseString;
    expect([gate submit:command scope:scope quote:YES] == nil, "revoked original cannot be quoted");
    [gate rememberIncoming:event scope:scope retainQuoteText:NO];
    expect([gate submit:command scope:scope quote:YES] == nil, "receive-only permission retains no quote body");

    NSString *fileID = @"18446744073709551615", *author = @"wxid_fixture_friend";
    NSString *fileBody = @"<msg><appmsg><title>fixture.pdf</title><type>6</type></appmsg></msg>";
    NSMutableDictionary *file = [event mutableCopy];
    [file addEntriesFromDictionary:@{@"message_id":fileID, @"native_type":@49, @"native_subtype":@6,
        @"message":@[@{@"type":@"weal_native_media", @"data":@{@"kind":@"file", @"name":@"fixture.pdf"}}]}];
    NSDictionary *capturedFile = @{@"type":@"49", @"media_kind":@"file", @"file_name":@"fixture.pdf", @"text":fileBody,
        @"server_id":fileID, @"author":author, @"conversation":@"123@chatroom"};
    [command addEntriesFromDictionary:@{@"task_id":NSUUID.UUID.UUIDString.lowercaseString,
        @"server_id":fileID, @"origin_server_id":fileID, @"origin_sender_id":author, @"quoted_media_kind":@"file"}];
    sender.nativeID = @"102";
    sender.last = nil;
    [gate rememberIncoming:file scope:scope];
    expect([gate submit:command scope:scope quote:YES] == nil && !sender.last, "file route alone supplies no quote body");
    NSMutableDictionary *wrongFile = [capturedFile mutableCopy];
    wrongFile[@"author"] = @"wxid_wrong_author";
    [gate rememberIncoming:file scope:scope original:wrongFile];
    expect([gate submit:command scope:scope quote:YES] == nil && !sender.last, "file body bound to the observed sender");
    [gate rememberIncoming:file scope:scope original:capturedFile];
    NSMutableDictionary *untyped = [command mutableCopy];
    [untyped removeObjectForKey:@"quoted_media_kind"];
    expect([gate submit:untyped scope:scope quote:YES] == nil && !sender.last, "untyped requests cannot quote a file original");
    command[@"quoted_media_kind"] = @"image";
    expect([gate submit:command scope:scope quote:YES] == nil && !sender.last, "image request cannot borrow a file original");
    command[@"quoted_media_kind"] = @"file";
    result = [gate submit:command scope:scope quote:YES];
    expect([result[@"receipt"][@"state"] isEqual:@"native_queued"] &&
        [sender.last[@"captured_quote"][@"text"] isEqual:fileBody], "authorized file keeps the exact original app message");
    NSString *fileXML = quoteXML(sender.last);
    expect([fileXML containsString:@"<type>49</type><svrid>18446744073709551615</svrid>"] &&
        [fileXML containsString:@"&lt;appmsg&gt;&lt;title&gt;fixture.pdf&lt;/title&gt;&lt;type&gt;6&lt;/type&gt;"],
        "outbound quote uses the original native type, full server ID and literal file XML");
    [gate clearQuoteOriginals];
    command[@"task_id"] = NSUUID.UUID.UUIDString.lowercaseString;
    expect([gate submit:command scope:scope quote:YES] == nil, "revoked file original cannot be quoted");
    if (argc > 1) {
        NSData *input = [NSData dataWithContentsOfFile:@(argv[1])];
        NSArray *references = input ? [NSJSONSerialization JSONObjectWithData:input options:0 error:nullptr] : nil;
        expect([references isKindOfClass:NSArray.class] && references.count == 10, "decoded media references supplied");
        for (NSDictionary *ref in references) {
            NSString *kind = ref[@"media_kind"], *target = ref[@"conversation"], *originID = ref[@"server_id"];
            BOOL group = [target hasSuffix:@"@chatroom"];
            FixtureSender *mediaSender = [FixtureSender new]; mediaSender.nativeID = @"201";
            WEALCaptureSendGate *mediaGate = [[WEALCaptureSendGate alloc] initWithSender:mediaSender snapshot:^{return scope;}];
            NSMutableDictionary *header = [scope mutableCopy];
            NSMutableDictionary *data = [@{@"kind":kind} mutableCopy];
            if ([kind isEqual:@"file"]) data[@"name"] = ref[@"file_name"];
            [header addEntriesFromDictionary:@{@"post_type":@"message", @"message_type":group ? @"group" : @"private",
                @"target_id":target, @"user_id":ref[@"author"], @"message_id":originID,
                @"native_type":@([ref[@"type"] intValue]),
                @"message":@[@{@"type":@"weal_native_media", @"data":data}]}];
            if (group) header[@"group_id"] = target;
            if ([kind isEqual:@"file"]) header[@"native_subtype"] = @6;
            NSMutableDictionary *request = [scope mutableCopy];
            [request addEntriesFromDictionary:@{@"task_id":NSUUID.UUID.UUIDString.lowercaseString,
                @"conversation_id":target, @"text":@"owned media reply <&>", @"server_id":originID,
                @"origin_server_id":originID, @"origin_sender_id":ref[@"author"], @"quoted_media_kind":kind}];
            [mediaGate rememberIncoming:header scope:scope original:ref];
            NSDictionary *queued = [mediaGate submit:request scope:scope quote:YES];
            expect([queued[@"receipt"][@"state"] isEqual:@"native_queued"], "decoded media passes actual send gate");
            NSString *bodyXML = quoteXML(mediaSender.last);
            NSXMLDocument *document = [[NSXMLDocument alloc] initWithXMLString:bodyXML options:0 error:nullptr];
            expect(document != nil, "native quote is parseable XML");
            for (NSString *field in @[@"type", @"svrid", @"fromusr", @"chatusr", @"content", @"msgsource", @"createtime"]) {
                NSDictionary *expected = @{@"type":ref[@"type"], @"svrid":originID,
                    @"fromusr":ref[@"from_user"], @"chatusr":ref[@"chat_user"], @"content":ref[@"text"],
                    @"msgsource":ref[@"source_xml"], @"createtime":[ref[@"created_at"] stringValue]};
                NSArray *nodes = [document nodesForXPath:[@"/msg/appmsg/refermsg/" stringByAppendingString:field] error:nullptr];
                expect(nodes.count == 1 && [[nodes[0] stringValue] isEqual:expected[field]], "original reference survives native quote serialization");
            }
            [mediaGate clearQuoteOriginals];
            request[@"task_id"] = NSUUID.UUID.UUIDString.lowercaseString;
            expect([mediaGate submit:request scope:scope quote:YES] == nil, "media reference disappears after permission withdrawal");
        }
    }

    NSString *cardBody = @"<msg><appmsg><title>owned private reply</title><type>57</type>"
        "<refermsg><type>1</type><svrid>55</svrid><content>owned inner speech</content></refermsg></appmsg></msg>";
    NSDictionary *card = @{@"type":@"49", @"app_subtype":@57, @"text":cardBody};
    NSMutableDictionary *cardEvent = [scope mutableCopy];
    [cardEvent addEntriesFromDictionary:@{@"message_id":fileID, @"post_type":@"message", @"message_type":@"private",
        @"target_id":author, @"user_id":author, @"native_type":@49, @"native_subtype":@57,
        @"message":@[@{@"type":@"weal_text_quote", @"data":@{@"server_id":@"55"}}]}];
    NSMutableDictionary *cardRequest = [scope mutableCopy];
    [cardRequest addEntriesFromDictionary:@{@"task_id":NSUUID.UUID.UUIDString.lowercaseString,
        @"conversation_id":author, @"text":@"reply to the complete card", @"server_id":fileID,
        @"origin_server_id":fileID, @"origin_sender_id":author, @"quoted_card_subtype":@57}];
    sender.nativeID = @"103"; sender.last = nil;
    [gate rememberIncoming:cardEvent scope:scope];
    expect([gate submit:cardRequest scope:scope quote:YES] == nil && !sender.last, "route alone cannot quote a private card");
    [gate rememberIncoming:cardEvent scope:scope original:card];
    NSMutableDictionary *invalidCard = [cardRequest mutableCopy];
    [invalidCard removeObjectForKey:@"quoted_card_subtype"];
    expect([gate submit:invalidCard scope:scope quote:YES] == nil && !sender.last, "private cards require their explicit subtype");
    invalidCard[@"quoted_card_subtype"] = @57; invalidCard[@"server_id"] = @"55"; invalidCard[@"origin_server_id"] = @"55";
    expect([gate submit:invalidCard scope:scope quote:YES] == nil && !sender.last, "inner ID grants no private card reply");
    result = [gate submit:cardRequest scope:scope quote:YES];
    expect([result[@"receipt"][@"state"] isEqual:@"native_queued"] &&
        [result[@"receipt"][@"quoted_card_subtype"] isEqual:@57], "card subtype stays bound to send evidence");
    NSXMLDocument *cardXML = [[NSXMLDocument alloc] initWithXMLString:quoteXML(sender.last) options:0 error:nullptr];
    expect([[[cardXML nodesForXPath:@"/msg/appmsg/refermsg/svrid" error:nullptr] firstObject].stringValue isEqual:fileID] &&
        [[[cardXML nodesForXPath:@"/msg/appmsg/refermsg/content" error:nullptr] firstObject].stringValue isEqual:cardBody],
        "native reference contains the full outer card and its exact ID");
    [gate clearQuoteOriginals]; cardRequest[@"task_id"] = NSUUID.UUID.UUIDString.lowercaseString;
    expect([gate submit:cardRequest scope:scope quote:YES] == nil, "withdrawn private card original cannot be quoted");

    for (auto build : {weal::capture::Build::v270645, weal::capture::Build::v270688}) {
    const bool newer = build == weal::capture::Build::v270688;
    fixtureStoredScope = scope; fixtureStoredReady = true;
    preparedBase = base; preparedProfile = weal::outbound::forBuild(build);
    WEALVersionedNativeSender *storedSender = [WEALVersionedNativeSender new];
    expect([[storedSender capabilities][@"text"] boolValue] && [[storedSender capabilities][@"quote"] boolValue] &&
        [[storedSender capabilities][@"private_quote_cards"] boolValue] == !newer,
        "current build enables proven complete stored send capabilities only");
    if (newer) expect([[storedSender capabilities][@"quote_media_kinds"] isEqual:@[]],
        "270688 does not advertise unadapted media quote features");
    for (bool quoted : {false, true}) {
        NSMutableDictionary *storedCommand = [scope mutableCopy];
        [storedCommand addEntriesFromDictionary:@{@"task_id":NSUUID.UUID.UUIDString.lowercaseString,
            @"conversation_id":@"wxid_fixture_friend", @"text":@"owned full client send", @"kind":quoted ? @"quote" : @"text"}];
        if (quoted) [storedCommand addEntriesFromDictionary:@{@"server_id":fileID, @"origin_sender_id":author,
            @"quoted_server_id":fileID, @"origin_server_id":fileID, @"quoted_card_subtype":@57,
            @"captured_quote":@{@"type":@"49", @"app_subtype":@57, @"server_id":fileID,
                @"author":author, @"conversation":author, @"text":cardBody}}];
        if (quoted && newer) {
            [storedCommand removeObjectForKey:@"quoted_card_subtype"];
            storedCommand[@"captured_quote"] = @{@"type":@"1", @"server_id":fileID,
                @"author":author, @"conversation":author, @"text":@"owned source text"};
        }
        unsigned calls = fixtureStoredCalls;
        expect([storedSender submit:storedCommand] == nil && fixtureStoredCalls == calls + 1,
            "accepted native job has no invented native or server receipt");
        expect([storedSender submit:storedCommand] == nil && fixtureStoredCalls == calls + 1,
            "duplicate task cannot submit a second native send");
        expect(quoted ? [fixtureStoredQuote isEqual:storedCommand[@"captured_quote"]] : fixtureStoredQuote == nil,
            "stored quote receives the complete authorized private card descriptor");
        NSString *native = quoted ? @"7730941132800000028" : @"7730941132800000027";
        auto done = fixtureStoredCompletion; fixtureStoredCompletion = nil;
        done(@{@"conversation":@"wxid_fixture_friend", @"local_id":quoted ? @"28" : @"27",
            @"created_at":@1800000000, @"native_id":native, @"native_type":quoted ? @49 : @1,
            @"native_subtype":quoted ? @57 : @0}, nil);
        // The native account job releases its submission completion before
        // the separately scheduled receipt job completes.
        done = nil;
        expect(fixtureReceiptCompletion != nil, "local insertion schedules an exact receipt query");
        auto receiptDone = fixtureReceiptCompletion; fixtureReceiptCompletion = nil;
        receiptDone(@{@"state":@"native_queued", @"native_id":native}, nil);
        NSMutableDictionary *bindingOnly = [storedCommand mutableCopy];
        [bindingOnly removeObjectForKey:@"text"]; [bindingOnly removeObjectForKey:@"captured_quote"];
        expect([[storedSender receipt:bindingOnly][@"state"] isEqual:@"native_queued"],
            "local record remains queued before a native server ID exists");
        receiptDone = fixtureReceiptCompletion; fixtureReceiptCompletion = nil;
        receiptDone(quoted ? @{@"state":@"native_failed", @"native_id":native} :
            @{@"state":@"server_accepted", @"native_id":native, @"server_id":@"18446744073709551614"}, nil);
        NSDictionary *actual = [storedSender receipt:bindingOnly];
        expect([actual[@"state"] isEqual:quoted ? @"native_failed" : @"server_accepted"], "stored terminal result reaches product sender");
        if (!quoted) expect([actual[@"server_id"] isEqual:@"18446744073709551614"], "stored full-width server ID survives integration");
        expect([[storedSender submit:storedCommand][@"state"] isEqual:actual[@"state"]] && fixtureStoredCalls == calls + 1,
            "terminal stored evidence never triggers a second CGI-only send");
    }
    fixtureStoredReady = false;
    expect(![[storedSender capabilities][@"text"] boolValue], "stored preflight independently disables current build sending");
    }
    // Exercise completion after every caller-owned shared_ptr has left scope,
    // including cancellation/error and a contradictory native identifier.
    fixtureStoredScope = scope;
    for (unsigned mode = 0; mode < 4; ++mode) {
        std::weak_ptr<Record> pendingRecord;
        NSString *native = [NSString stringWithFormat:@"%u", 1000 + mode];
        unsigned priorQueries = fixtureReceiptCalls;
        {
            auto owned = fresh();
            owned->storedSend = true; owned->nativeID = 1000 + mode;
            owned->storedKey = @{@"conversation":@"wxid_fixture_friend", @"native_id":native};
            pendingRecord = owned;
            queryStoredReceipt(owned, scope);
            queryStoredReceipt(owned, scope);
            expect(fixtureReceiptCalls == priorQueries + 1 && owned->queryingStored,
                "in-flight receipt queries coalesce while the owner leaves scope");
        }
        expect(!pendingRecord.expired(), "pending receipt completion owns the actual record");
        auto delayed = fixtureReceiptCompletion; fixtureReceiptCompletion = nil;
        if (mode == 0) delayed(@{@"state":@"server_accepted", @"native_id":native,
            @"server_id":@"18446744073709551614"}, nil);
        else if (mode == 1) delayed(@{@"state":@"native_failed", @"native_id":native}, nil);
        else if (mode == 2) delayed(nil, @"owned_job_cancelled");
        else delayed(@{@"state":@"server_accepted", @"native_id":@"9999", @"server_id":@"44"}, nil);
        {
            auto retained = pendingRecord.lock();
            expect(retained && !retained->queryingStored, "late completion safely unlocks the retained record");
            if (mode == 0) expect(retained->completed && retained->serverID == UINT64_MAX - 1,
                "late server receipt keeps the exact full-width server identifier");
            else if (mode == 1) expect(retained->completed && retained->failed,
                "late native failure remains a failure");
            else if (mode == 2) expect(!retained->completed && !retained->failed && !retained->serverID,
                "late cancellation invents no send result");
            else expect(retained->conflict && !retained->serverID,
                "late wrong native identifier still conflicts");
        }
        delayed = nil;
        expect(pendingRecord.expired(), "completed receipt releases its last shared ownership");
    }
    std::printf("{\"checks\":%u,\"synthetic_only\":true,\"wechat_loaded\":false,\"native_submit_executed\":false}\n", checks);
#else
    (void)argc; (void)argv;
    std::printf("{\"supported\":false}\n");
#endif
    return 0;
} }
