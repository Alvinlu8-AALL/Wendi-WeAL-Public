#import "native_contacts.h"
#import "login_lifecycle.h"
#import "network_capture.h"
#include "../identifiers.h"
#include <CommonCrypto/CommonDigest.h>
#include <array>
#include <atomic>
#include <cstring>
#include <pthread.h>
#include <unordered_set>
#include <utility>

namespace {
#if defined(__arm64__)
std::atomic<uintptr_t> prepared{0};
constexpr weal::capture::FunctionSpan functions270390[] = {
#include "native_contacts_fingerprints.inc"
};
constexpr weal::capture::FunctionSpan functions270604[] = {
#include "native_contacts_270604_fingerprints.inc"
};
constexpr weal::capture::FunctionSpan functions270645[] = {
#include "native_contacts_270645_fingerprints.inc"
};
constexpr weal::capture::FunctionSpan functions270688[] = {
#include "native_contacts_270688_fingerprints.inc"
};
struct ContactProfile {
    weal::capture::Build build;
    uintptr_t loginTable, cacheTable, releaseShared;
    // Zero keeps the older build on its existing key-only primary map path.
    uintptr_t contactOwnerTable;
    const weal::capture::FunctionSpan *functions;
    size_t functionCount;
};
constexpr ContactProfile profiles[] = {
    {weal::capture::Build::v270390,0x9776ca0,0x97757b8,0x12499c,0,
     functions270390,sizeof(functions270390)/sizeof(*functions270390)},
    {weal::capture::Build::v270604,0x85f63e0,0x85f4040,0x1f3d7c4,0x8532bb0,
     functions270604,sizeof(functions270604)/sizeof(*functions270604)},
    {weal::capture::Build::v270645,0x8942e88,0x8940ae0,0x1fb2b14,0x887e0f0,
     functions270645,sizeof(functions270645)/sizeof(*functions270645)},
    {weal::capture::Build::v270688,0x8942e88,0x8940ae0,0x1fb2fd4,0x887e0f0,
     functions270688,sizeof(functions270688)/sizeof(*functions270688)}
};
std::atomic<const ContactProfile *> preparedProfile{nullptr};
template<class T> bool read(uintptr_t p, T &v) {
    return p && wealReadOwnCaptureBytes(nullptr, p, &v, sizeof(v));
}
bool table(uintptr_t p, uintptr_t expected) { uintptr_t v = 0; return read(p, v) && v == expected; }
bool objectAddress(uintptr_t p) { return p >= 4096 && p % 8 == 0 && p <= UINTPTR_MAX - 4096; }
constexpr NSUInteger labelLimit = 512, labelBudget = 4 * 1024 * 1024;
// Copy only bounded UTF-8. Empty is a known empty field; nil is unavailable.
// The caller holds the cache lock. Header/body rereads detect an observed
// mutation, but do not replace the native object's locking/lifetime contract.
NSString *contactString(uintptr_t address, NSUInteger limit) {
    if (!objectAddress(address) || limit > labelLimit) return nil;
    std::array<uint8_t, 24> string{}, again{};
    if (!read(address, string)) return nil;
    uintptr_t p = address;
    uint64_t size = string[23], capacity = 23;
    const bool heap = size & 128;
    if (heap) {
        std::memcpy(&p, string.data(), 8); std::memcpy(&size, string.data() + 8, 8);
        std::memcpy(&capacity, string.data() + 16, 8); capacity &= 0x7fffffffffffffffULL;
        if (capacity < 24) return nil;
    }
    if (!p || size >= capacity || size > limit) return nil;
    std::array<uint8_t, labelLimit + 1> bytes{}, copied{};
    if (heap) {
        if (!wealReadOwnCaptureBytes(nullptr, p, bytes.data(), size + 1) ||
            !wealReadOwnCaptureBytes(nullptr, p, copied.data(), size + 1) ||
            std::memcmp(bytes.data(), copied.data(), size + 1)) return nil;
    } else std::memcpy(bytes.data(), string.data(), size + 1);
    if (bytes[size] || std::memchr(bytes.data(), 0, size) || !read(address, again) || string != again) return nil;
    NSString *value = [[NSString alloc] initWithBytes:bytes.data() length:size encoding:NSUTF8StringEncoding];
    for (NSUInteger i = 0; i < value.length; ++i) {
        unichar c = [value characterAtIndex:i];
        if (c < 0x20 || (c >= 0x7f && c <= 0x9f)) return nil;
    }
    return value;
}
NSString *identifier(uintptr_t p) {
    NSString *value = contactString(p, 127);
    return value.length ? value : nil;
}
// Both locks are system libc++ mutexes backed by pthread_mutex_t in these images.
// A busy cache is a retryable miss: never wait while holding the login guard.
struct TryLock {
    pthread_mutex_t *mutex;
    bool acquired;
    explicit TryLock(uintptr_t address) : mutex(reinterpret_cast<pthread_mutex_t *>(address)),
        acquired(address && pthread_mutex_trylock(mutex) == 0) {}
    ~TryLock() { if (acquired) pthread_mutex_unlock(mutex); }
};
struct Shared {
    uintptr_t value = 0, owner = 0;
};
struct OwnedService {
    Shared shared;
    uintptr_t release;
    explicit OwnedService(uintptr_t address) : release(address) {}
    ~OwnedService() {
        if (shared.owner) reinterpret_cast<void (*)(Shared *)>(release)(&shared);
    }
};
bool cacheService(uintptr_t registry, uintptr_t cacheTable, OwnedService &result) {
    if (!objectAddress(registry)) return false;
    TryLock lock(registry + 0x30);
    if (!lock.acquired) return false;
    uintptr_t node = 0; size_t size = 0;
    if (!read(registry + 0x80, node) || !read(registry + 0x88, size) || size > 1024) return false;
    std::unordered_set<uintptr_t> visited;
    // Registry lookups in the pinned builds use shared_ptr at node +28/+30.
    // Match the actual cache object vtable; never infer a base-class offset.
    for (size_t n = 0; node && n < size; ++n) {
        if (!visited.insert(node).second) return false;
        Shared candidate;
        if (!read(node + 0x28, candidate)) return false;
        if (candidate.value && table(candidate.value, cacheTable)) {
            int64_t references = -1;
            if (!candidate.owner || candidate.owner % 8 || !read(candidate.owner + 8, references) ||
                references < 0 || references > 1000000) return false;
            __atomic_fetch_add(reinterpret_cast<int64_t *>(candidate.owner + 8), int64_t{1}, __ATOMIC_RELAXED);
            result.shared = candidate;
            return true;
        }
        if (!read(node, node)) return false;
    }
    return false;
}
// Both reviewed cache node kinds in 270604/270645/270688 have key+10 and shared_ptr+28/+30.
// Read only the pinned Contact copy allocation; do not reinterpret other
// shared object types or use alias/labels to identify or route a conversation.
NSDictionary *contactLabels(uintptr_t node, NSString *chat, uintptr_t base,
                            const ContactProfile &profile, NSUInteger &remaining) {
    if (!profile.contactOwnerTable || !remaining) return nil;
    Shared value, after;
    int64_t references = -1;
    if (!read(node + 0x28, value) || !objectAddress(value.owner) ||
        value.value != value.owner + 0x18 || !table(value.owner, base + profile.contactOwnerTable) ||
        !read(value.owner + 8, references) || references < 0 || references > 1000000 ||
        ![identifier(value.value + 8) isEqual:chat]) return nil;
    NSMutableDictionary *labels = [NSMutableDictionary new];
    NSUInteger used = 0;
    // 4064f70 / 4174a30 / 41746f0 field registration: remark+60, nick_name+a8, alias+20.
    const std::array<std::pair<NSString *, uintptr_t>, 3> fields = {{{@"nickname", 0xa8},
                                                                  {@"remark", 0x60}, {@"alias", 0x20}}};
    for (const auto &field : fields) {
        NSString *text = contactString(value.value + field.second, labelLimit);
        if (!text) continue;
        used += [text lengthOfBytesUsingEncoding:NSUTF8StringEncoding];
        labels[field.first] = text;
    }
    if (used > remaining || !read(node + 0x28, after) ||
        value.value != after.value || value.owner != after.owner ||
        ![identifier(value.value + 8) isEqual:chat] || ![identifier(node + 0x10) isEqual:chat]) return nil;
    remaining -= used;
    return [labels copy];
}
#endif
}

bool wealPrepareNativeContactsAtStartup(const WEALCaptureImage &image) {
#if defined(__arm64__)
    if (!image.base || !image.profile || prepared.load()) return false;
    const ContactProfile *profile = nullptr;
    for (const auto &candidate : profiles) if (candidate.build == image.profile->build) profile = &candidate;
    if (!profile) return false;
    std::array<uint8_t, 16384> bytes{};
    constexpr char hex[] = "0123456789abcdef";
    for (size_t index = 0; index < profile->functionCount; ++index) {
        const auto &span = profile->functions[index];
        if (span.bytes > bytes.size() || !wealReadOwnCaptureBytes(nullptr, image.base + span.rva, bytes.data(), span.bytes)) return false;
        unsigned char digest[32]; CC_SHA256(bytes.data(), static_cast<CC_LONG>(span.bytes), digest);
        for (size_t i = 0; i < 32; ++i)
            if (hex[digest[i] >> 4] != span.sha256[i * 2] || hex[digest[i] & 15] != span.sha256[i * 2 + 1]) return false;
    }
    preparedProfile.store(profile);
    prepared.store(image.base);
    return true;
#else
    (void)image; return false;
#endif
}

NSDictionary *wealNativeContacts(NSDictionary *scope) {
#if defined(__arm64__)
    if (!NSThread.isMainThread || !prepared.load()) return nil;
    const auto *profile = preparedProfile.load();
    if (!profile) return nil;
    @try { try {
    __block NSDictionary *result = nil;
    bool valid = wealWithNativeLogin(scope, ^(uintptr_t base, uintptr_t root) {
        if (base != prepared.load()) return;
        uintptr_t context = 0, registry = 0;
        if (!read(root + 0x68, context) || !table(context, base + profile->loginTable) ||
            !read(context + 0x368, registry) || !registry) return;
        OwnedService service(base + profile->releaseShared);
        if (!cacheService(registry, base + profile->cacheTable, service)) return;
        uintptr_t object = service.shared.value;
        if (!objectAddress(object)) return;
        NSMutableArray *entries = [NSMutableArray new];
        NSMutableSet *identifiers = [NSMutableSet new];
        {
            TryLock lock(object + 0x130);
            if (!lock.acquired) return;
            size_t count = 0;
            uintptr_t node = 0;
            // Never invoke the native find method: its LRU path reorders nodes.
            if (!read(object + 0xa8, node) || !read(object + 0xb0, count) || count > 20000) return;
            NSUInteger remaining = labelBudget;
            std::unordered_set<uintptr_t> visited;
            auto append = [&](uintptr_t current) {
                NSString *chat = identifier(current + 0x10);
                auto id = weal::identifierBytes(chat);
                BOOL room = weal::room(id), person = weal::person(id);
                if ((!room && !person) || [chat isEqual:scope[@"self_id"]] || [identifiers containsObject:chat]) return;
                [identifiers addObject:chat];
                NSMutableDictionary *row = [@{@"id":chat, @"kind":room ? @"group" : @"private"} mutableCopy];
                NSDictionary *labels = contactLabels(current, chat, base, *profile, remaining);
                if (labels) [row addEntriesFromDictionary:labels];
                [entries addObject:[row copy]];
            };
            for (size_t n = 0; n < count; ++n) {
                if (!objectAddress(node) || !visited.insert(node).second) return;
                append(node);
                if (!read(node, node)) return;
            }
            if (node) return;
            if (profile->contactOwnerTable) {
                // 270604: 3afa9f0 -> 3afb0ec -> 3afd7ac.
                // 270645: 3be65b0 -> 3be6cac -> 3be936c.
                // 270688: 3be61f0 -> 3be68ec -> 3be8fac. A separate already-loaded
                // list. It is not the pending-update set and is not a full DB.
                const uintptr_t sentinel = object + 0xc0;
                uintptr_t tail = 0, previous = sentinel;
                size_t cached = 0;
                if (!read(sentinel, tail) || !read(sentinel + 8, node) ||
                    !read(sentinel + 0x10, cached) || cached > 10000 || cached > 20000 - count) return;
                for (size_t n = 0; n < cached; ++n) {
                    uintptr_t back = 0, next = 0;
                    if (node == sentinel || !objectAddress(node) || !visited.insert(node).second ||
                        !read(node, back) || back != previous || !read(node + 8, next)) return;
                    append(node); // A duplicate ID keeps the primary-map row.
                    previous = node; node = next;
                }
                if (node != sentinel || tail != previous) return;
            }
        }
        // Only copied Foundation values survive the cache lock.
        [entries sortUsingComparator:^NSComparisonResult(NSDictionary *a, NSDictionary *b) {
            return [a[@"id"] compare:b[@"id"] options:NSLiteralSearch];
        }];
        result = @{@"scope":scope, @"source":@"loaded_cache", @"complete":@NO, @"entries":entries};
    });
    return valid ? result : nil;
    } catch (...) { return nil; } } @catch (NSException *) { return nil; }
#else
    (void)scope; return nil;
#endif
}
