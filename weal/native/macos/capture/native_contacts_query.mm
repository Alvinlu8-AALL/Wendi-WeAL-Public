#import "native_contacts_query.h"
#import "network_capture.h"
#include "../identifiers.h"
#include <CommonCrypto/CommonDigest.h>
#include <array>
#include <atomic>
#include <cstring>
#include <string>

namespace {
template<size_t Size> struct alignas(8) NativeBytes { uint8_t bytes[Size]; };
using Handle = NativeBytes<0xa8>;
using PropertyList = NativeBytes<0x20>;
using Select = NativeBytes<0x40>;
using Contact = NativeBytes<0x3e0>;
using Business = NativeBytes<0x120>;
// A nontrivial 16-byte result uses x8, matching native shared_ptr returns.
struct Shared { uintptr_t object = 0, owner = 0; ~Shared() {} };
struct Runtime {
    uintptr_t base = 0;
    Shared (*manager)(uintptr_t) = nullptr;
    void (*release)(Shared *) = nullptr;
    Handle (*handle)(uintptr_t) = nullptr;
    void (*handleDestroy)(Handle *) = nullptr;
    uintptr_t (*properties)() = nullptr;
    void (*selectProperties)(PropertyList *, uintptr_t) = nullptr;
    void (*selectPropertiesDestroy)(PropertyList *) = nullptr;
    void (*rowProperties)(PropertyList *, uintptr_t) = nullptr;
    void (*rowPropertiesDestroy)(PropertyList *) = nullptr;
    void (*tables)(PropertyList *, uintptr_t) = nullptr;
    void (*tablesDestroy)(PropertyList *) = nullptr;
    void (*select)(Select *) = nullptr;
    void (*selectDestroy)(Select *) = nullptr;
    Select *(*from)(Select *, PropertyList *) = nullptr;
    Select *(*columns)(Select *, PropertyList *) = nullptr;
    bool (*prepare)(Handle *, Select *) = nullptr;
    bool (*step)(Handle *) = nullptr;
    bool (*done)(Handle *) = nullptr;
    void (*reset)(Handle *) = nullptr;
    Contact (*row)(Handle *, PropertyList *) = nullptr;
    void (*rowDestroy)(Contact *) = nullptr;
    Business (*business)(uintptr_t, const std::string *) = nullptr;
    void (*businessDestroy)(void *) = nullptr;
};
Runtime runtime;
std::atomic<bool> prepared{false};
template<class T> bool read(uintptr_t address, T &value) {
    return address && wealReadOwnCaptureBytes(nullptr, address, &value, sizeof(value));
}
template<class T> struct Cleanup {
    T *object; void (*destroy)(T *);
    ~Cleanup() { destroy(object); }
};
NSString *field(uintptr_t address, NSUInteger limit) {
    std::array<uint8_t, 24> data{};
    if (!read(address, data)) return nil;
    uint64_t length = data[23], capacity = 23;
    uintptr_t start = address;
    if (length & 128) {
        std::memcpy(&start, data.data(), 8); std::memcpy(&length, data.data() + 8, 8);
        std::memcpy(&capacity, data.data() + 16, 8); capacity &= 0x7fffffffffffffffULL;
    }
    if (!start || length > limit || length >= capacity) return nil;
    std::array<uint8_t, 513> bytes{};
    if (!wealReadOwnCaptureBytes(nullptr, start, bytes.data(), length + 1) || bytes[length] ||
        std::memchr(bytes.data(), 0, length)) return nil;
    NSString *result = [[NSString alloc] initWithBytes:bytes.data() length:length encoding:NSUTF8StringEncoding];
    for (NSUInteger n = 0; n < result.length; n++) {
        unichar c = [result characterAtIndex:n];
        if (c < 32 || (c >= 127 && c <= 159)) return nil;
    }
    return result;
}
bool directoryIdentifier(NSString *value) {
    auto bytes = weal::identifierBytes(value);
    if (weal::asciiId(bytes) || weal::room(bytes)) return true;
    for (std::string_view suffix : {"@openim", "@im.chatroom"})
        if (bytes.size() > suffix.size() && bytes.substr(bytes.size() - suffix.size()) == suffix &&
            weal::asciiId(bytes.substr(0, bytes.size() - suffix.size()))) return true;
    return false;
}
bool scan(const Runtime &api, uintptr_t table, WEALNativeAccountContext *context,
          NSMutableDictionary<NSString *, NSDictionary *> *entries, NSUInteger &rows, NSUInteger &labelBytes) {
    uintptr_t database = 0;
    if (!read(table + 0x18, database) || !database) return false;
    // These native return values contain self-references. Initialize them in
    // their final stack location; never memcpy or move a live WCDB handle/list.
    Handle handle = api.handle(database);
    Cleanup<Handle> handleOwner{&handle, api.handleDestroy};
    uintptr_t properties = api.properties();
    if (!properties) return false;
    PropertyList selected{}, projected{}, tables{};
    api.selectProperties(&selected, properties);
    Cleanup<PropertyList> selectedOwner{&selected, api.selectPropertiesDestroy};
    *reinterpret_cast<uintptr_t *>(&selected) = api.base + 0x886fed8;
    api.rowProperties(&projected, properties);
    Cleanup<PropertyList> projectedOwner{&projected, api.rowPropertiesDestroy};
    *reinterpret_cast<uintptr_t *>(&projected) = api.base + 0x89f5d20;
    api.tables(&tables, table);
    Cleanup<PropertyList> tablesOwner{&tables, api.tablesDestroy};
    *reinterpret_cast<uintptr_t *>(&tables) = api.base + 0x886fd80;
    Select statement{};
    api.select(&statement);
    Cleanup<Select> statementOwner{&statement, api.selectDestroy};
    api.columns(api.from(&statement, &tables), &selected);
    // An unfiltered SELECT over the actual native table, with no cache/FTS
    // lookup and no mutation. The row loop preserves prepare/step/EOF errors.
    if (!api.prepare(&handle, &statement)) return false;
    Cleanup<Handle> reset{&handle, api.reset};
    for (;;) {
        if (![context isCurrent] || !api.step(&handle)) return false;
        if (api.done(&handle)) return true;
        if (++rows > 50000) return false;
        Contact contact = api.row(&handle, &projected);
        Cleanup<Contact> rowOwner{&contact, api.rowDestroy};
        uintptr_t object = reinterpret_cast<uintptr_t>(&contact);
        NSString *identifier = field(object + 8, 127);
        if (!identifier) return false;
        bool group = weal::room(weal::identifierBytes(identifier));
        if (!directoryIdentifier(identifier) ||
            [identifier isEqual:context.scope[@"self_id"]] || entries[identifier]) continue;
        if (entries.count >= 20000) return false;
        NSString *kind = group ? @"group" : weal::person(weal::identifierBytes(identifier)) ? @"private" : @"other";
        NSMutableDictionary *entry = [@{@"id":identifier, @"kind":kind} mutableCopy];
        // The pinned contact registration names these integer members, and its
        // row setters write 32 bits. In particular, private routing is not proof
        // of a friend relationship; preserve the actual native values.
        int32_t localType = 0, deleteFlag = 0;
        uint32_t contactFlag = 0;
        if (!read(object + 4, localType) || !read(object + 0x50, deleteFlag) ||
            !read(object + 0x54, contactFlag)) return false;
        NSMutableDictionary *relation = [@{@"local_type":@(localType), @"delete_flag":@(deleteFlag),
            @"contact_flag":@(contactFlag)} mutableCopy];
        for (const auto &item : {std::pair<NSString *, uintptr_t>{@"nickname", 0xa8},
                                {@"remark", 0x60}, {@"alias", 0x20}}) {
            NSString *label = field(object + item.second, 512);
            if (!label) continue;
            labelBytes += [label lengthOfBytesUsingEncoding:NSUTF8StringEncoding];
            if (labelBytes > 4 * 1024 * 1024) return false;
            entry[item.first] = label;
        }
        if (entry[@"alias"]) relation[@"has_alias"] = @([entry[@"alias"] length] > 0);
        entry[@"relation"] = relation;
        entries[identifier] = [entry copy];
    }
}
#if defined(__arm64__)
constexpr weal::capture::FunctionSpan spans[] = {
#include "native_contacts_query_270645_fingerprints.inc"
};
bool fingerprint(uintptr_t base) {
    std::array<uint8_t, 16384> bytes{};
    constexpr char hex[] = "0123456789abcdef";
    for (const auto &span : spans) {
        if (span.bytes > bytes.size() || !wealReadOwnCaptureBytes(nullptr, base + span.rva, bytes.data(), span.bytes)) return false;
        unsigned char digest[32]; CC_SHA256(bytes.data(), static_cast<CC_LONG>(span.bytes), digest);
        for (size_t n = 0; n < 32; n++)
            if (hex[digest[n] >> 4] != span.sha256[n * 2] || hex[digest[n] & 15] != span.sha256[n * 2 + 1]) return false;
    }
    return true;
}
#endif
}

bool wealPrepareNativeContactQueryAtStartup(const WEALCaptureImage &image) {
#if defined(__arm64__)
    if (!image.base || !image.profile || image.profile->build != weal::capture::Build::v270645 || !fingerprint(image.base)) return false;
    Runtime api;
    api.base = image.base;
#define BIND(member, rva) api.member = reinterpret_cast<decltype(api.member)>(image.base + rva)
    BIND(manager, 0x20ec4ec); BIND(release, 0x1fb2b14);
    BIND(handle, 0x4c2c6cc); BIND(handleDestroy, 0x4c2f1ac);
    BIND(properties, 0x4173b28);
    BIND(selectProperties, 0x25d15a4); BIND(selectPropertiesDestroy, 0x23d1664);
    BIND(rowProperties, 0x23d16e4); BIND(rowPropertiesDestroy, 0x4c317dc);
    BIND(tables, 0x243bd38); BIND(tablesDestroy, 0x23d0228);
    BIND(select, 0x4c14b94); BIND(selectDestroy, 0x4c14bb4);
    BIND(from, 0x4c14d78); BIND(columns, 0x4c14bd4);
    BIND(prepare, 0x4c2b0ac); BIND(step, 0x4c2b148); BIND(done, 0x4c2b178); BIND(reset, 0x4c2b118);
    BIND(row, 0x266363c); BIND(rowDestroy, 0x21105d0);
    BIND(business, 0x2652fcc); BIND(businessDestroy, 0x25fd534);
#undef BIND
    runtime = api; prepared.store(true, std::memory_order_release);
    return true;
#else
    (void)image; return false;
#endif
}
bool wealNativeContactQueryAvailable(void) { return prepared.load(std::memory_order_acquire) && wealNativeMessageStoreAvailable(); }
bool wealReadNativeContactDirectory(NSDictionary *scope, WEALNativeAccountJobCompletion completion) {
    if (!wealNativeContactQueryAvailable()) return false;
    return wealScheduleNativeAccountJob(scope, ^id(WEALNativeAccountContext *context) {
        const Runtime api = runtime;
        Shared manager = api.manager(context.serviceRegistry);
        Cleanup<Shared> managerOwner{&manager, api.release};
        uintptr_t store = 0, data = 0, primary = 0, secondary = 0;
        if (!manager.object || !read(manager.object + 0x188, store) || !store || !read(store + 8, data) || !data ||
            !read(data + 0x80, primary) || !primary || !read(data + 0x88, secondary) || !secondary) return nil;
        NSMutableDictionary *entries = [NSMutableDictionary new];
        NSUInteger rows = 0, labels = 0;
        if (!scan(api, primary, context, entries, rows, labels) ||
            (secondary != primary && !scan(api, secondary, context, entries, rows, labels)) || ![context isCurrent]) return nil;
        // The client joins biz_info through the same store's username mapping.
        // A missing row remains unknown; only its actual type classifies a
        // public account as a subscription or an official service.
        for (NSString *identifier in entries.allKeys) {
            if (![identifier hasPrefix:@"gh_"]) continue;
            if (![context isCurrent]) return nil;
            std::string username(identifier.UTF8String);
            Business business = api.business(data, &username);
            if (!(business.bytes[0] & 1)) continue;
            Cleanup<void> businessOwner{business.bytes + 8, api.businessDestroy};
            uintptr_t object = reinterpret_cast<uintptr_t>(business.bytes + 8);
            NSString *returned = field(object + 8, 127);
            int32_t type = 0;
            if (![returned isEqual:identifier] || !read(object + 0x20, type)) return nil;
            NSMutableDictionary *entry = [entries[identifier] mutableCopy];
            NSMutableDictionary *relation = [entry[@"relation"] mutableCopy];
            relation[@"business_type"] = @(type); entry[@"relation"] = relation;
            entries[identifier] = entry;
        }
        if (![context isCurrent]) return nil;
        NSArray *keys = [entries.allKeys sortedArrayUsingSelector:@selector(compare:)];
        NSMutableArray *ordered = [NSMutableArray arrayWithCapacity:keys.count];
        for (NSString *key in keys) [ordered addObject:entries[key]];
        return @{@"scope":context.scope, @"source":@"native_local_database", @"complete":@YES, @"entries":ordered};
    }, completion);
}
