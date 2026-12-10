#import "native_download.h"
#import "login_lifecycle.h"
#import "network_capture.h"
#import "../session/message-id.h"
#import "../file-name.h"
#include "native_download_layout.h"
#include "native_download_profile.h"
#include "../identifiers.h"
#include <CommonCrypto/CommonDigest.h>
#include <algorithm>
#include <array>
#include <atomic>
#include <cerrno>
#include <cstdlib>
#include <fcntl.h>
#include <map>
#include <memory>
#include <sys/stat.h>
#include <unistd.h>
#include <vector>


namespace {
#if defined(__arm64__)
using namespace weal::download270390;
using Erased = void (*)();
std::atomic<uintptr_t> prepared{0};
std::atomic<const weal::download::Profile *> preparedProfile{nullptr};
constexpr NSUInteger ByteLimit = 64 * 1024 * 1024, PendingByteLimit = 256 * 1024 * 1024;
constexpr size_t PendingLimit = 8;
template<class T> bool read(uintptr_t p, T &v) {
    return p && wealReadOwnCaptureBytes(nullptr, p, &v, sizeof(v));
}
bool nativeString(uintptr_t address, std::string &value, size_t limit) {
    std::array<uint8_t, 24> bytes{};
    if (!read(address, bytes)) return false;
    uint64_t count = bytes[23], capacity = 23;
    if (count & 128) {
        std::memcpy(&address, bytes.data(), 8); std::memcpy(&count, bytes.data() + 8, 8);
        std::memcpy(&capacity, bytes.data() + 16, 8); capacity &= 0x7fffffffffffffffULL;
    }
    if (!address || !count || count >= capacity || count > limit) return false;
    value.resize(count + 1);
    if (!wealReadOwnCaptureBytes(nullptr, address, value.data(), count + 1) || value[count]) return false;
    value.resize(count); return value.find('\0') == std::string::npos;
}
bool boundedString(const std::string &value, size_t limit) {
    return !value.empty() && value.size() <= limit && value.find('\0') == std::string::npos;
}
struct Shared { uintptr_t object = 0, owner = 0; };
struct State {
    NSString *token = nil;
    NSDictionary *scope = nil;
    BOOL (^authorize)(void) = nil;
    void (^completion)(NSData *) = nil;
    uintptr_t base = 0;
    const weal::download::Profile *profile = nullptr;
    std::string taskKey, fileID, directory, destination;
    uint32_t fileType = 0;
    uint64_t expected = 0;
    NSUInteger limit = 0;
    NSTimeInterval deadline = 0;
    int directoryFD = -1;
    // These two flags cross threads; the other mutable flags belong to main.
    std::atomic<bool> callbackClaimed{false}, authenticationAllowed{true};
    bool admitted = false, terminal = false, delivered = false, revoked = false, cancelRequested = false;
    ~State() {
        if (directoryFD >= 0) {
            unlinkat(directoryFD, "asset", 0);
            close(directoryFD);
        }
        if (!directory.empty()) rmdir(directory.c_str());
    }
};
struct Callback;
struct Prefix { const Erased *vtable; Callback *owner; };
struct Callback {
    Prefix prefix{};
    std::shared_ptr<State> state;
    std::array<Erased, 16> table{};
};
// Registry owns the only durable strong reference. Native tasks hold weak refs;
// keep the proxy until ALL task weak refs and transient strong refs disappear.
// Dropping it earlier would route a late native event to the global callback.
std::map<std::string, std::shared_ptr<Prefix>> pending;
NSTimer *watchdog = nil;

bool hasRoom(uint64_t expected) {
    if (pending.size() >= PendingLimit || expected > ByteLimit) return false;
    uint64_t reserved = 0;
    for (const auto &entry : pending) reserved += entry.second->owner->state->expected;
    return reserved <= PendingByteLimit && expected <= PendingByteLimit - reserved;
}

bool authorized(const std::shared_ptr<State> &state) {
    if (state->revoked || !state->authorize) return false;
    __block bool allowed = false;
    bool same = wealWithNativeLogin(state->scope, ^(uintptr_t base, uintptr_t) {
        if (base == state->base) allowed = state->authorize();
    });
    return same && allowed;
}
void deliver(const std::shared_ptr<State> &state, NSData *bytes) {
    if (state->delivered) return;
    state->delivered = true;
    state->authenticationAllowed.store(false);
    auto completion = state->completion;
    state->completion = nil;
    state->authorize = nil;
    if (completion) completion(bytes);
}
void cancel(const std::shared_ptr<State> &state) {
    state->revoked = true;
    state->authenticationAllowed.store(false);
    // Cancellation never retries a download or claims that native stopped.
    if (state->admitted && !state->terminal && !state->cancelRequested) {
        wealWithNativeLogin(state->scope, ^(uintptr_t base, uintptr_t) {
            if (base != state->base || !state->profile) return;
            state->cancelRequested = true;
            reinterpret_cast<int (*)(const std::string *)>(base + state->profile->cancel)(&state->taskKey);
        });
    }
    deliver(state, nil);
}
bool quiescent(const std::shared_ptr<Prefix> &callback) {
    Shared representation;
    static_assert(sizeof(callback) == sizeof(representation));
    std::memcpy(&representation, &callback, sizeof(representation));
    if (representation.object != reinterpret_cast<uintptr_t>(callback.get()) || !representation.owner) return false;
    // libc++ stores reference counts minus one. One registry strong reference
    // and zero external weak references means both counters are zero.
    return __atomic_load_n(reinterpret_cast<int64_t *>(representation.owner + 8), __ATOMIC_ACQUIRE) == 0 &&
        __atomic_load_n(reinterpret_cast<int64_t *>(representation.owner + 16), __ATOMIC_ACQUIRE) == 0;
}
bool sharedABI(const std::shared_ptr<Prefix> &callback) {
    Shared representation;
    std::memcpy(&representation, &callback, sizeof(representation));
    if (representation.object != reinterpret_cast<uintptr_t>(callback.get()) || !representation.owner || representation.owner % 8) return false;
    auto strong = reinterpret_cast<int64_t *>(representation.owner + 8);
    auto weak = reinterpret_cast<int64_t *>(representation.owner + 16);
    if (__atomic_load_n(strong, __ATOMIC_RELAXED) != callback.use_count() - 1 ||
        __atomic_load_n(weak, __ATOMIC_RELAXED) != 0) return false;
    {
        std::weak_ptr<Prefix> observer(callback);
        if (__atomic_load_n(weak, __ATOMIC_RELAXED) != 1 || observer.lock().get() != callback.get()) return false;
    }
    return __atomic_load_n(weak, __ATOMIC_RELAXED) == 0;
}
NSData *readDestination(const std::shared_ptr<State> &state) {
    int fd = openat(state->directoryFD, "asset", O_RDONLY | O_CLOEXEC | O_NOFOLLOW | O_NONBLOCK);
    if (fd < 0) return nil;
    struct Close { int fd; ~Close() { close(fd); } } closeFile{fd};
    struct stat before{}, after{};
    if (fstat(fd, &before) || !S_ISREG(before.st_mode) || before.st_uid != getuid() || before.st_nlink != 1 ||
        before.st_size <= 0 || uint64_t(before.st_size) != state->expected || uint64_t(before.st_size) > state->limit) return nil;
    NSMutableData *bytes = [NSMutableData dataWithLength:static_cast<NSUInteger>(before.st_size)];
    auto output = static_cast<uint8_t *>(bytes.mutableBytes);
    size_t offset = 0;
    while (offset < bytes.length) {
        if (!state->authenticationAllowed.load()) return nil;
        size_t length = std::min<size_t>(65536, bytes.length - offset);
        ssize_t count = pread(fd, output + offset, length, static_cast<off_t>(offset));
        if (count < 0 && errno == EINTR) continue;
        if (count <= 0) return nil;
        offset += static_cast<size_t>(count);
    }
    uint8_t extra = 0;
    if (pread(fd, &extra, 1, static_cast<off_t>(bytes.length)) != 0 || fstat(fd, &after) ||
        before.st_dev != after.st_dev || before.st_ino != after.st_ino || before.st_size != after.st_size ||
        before.st_mtimespec.tv_sec != after.st_mtimespec.tv_sec || before.st_mtimespec.tv_nsec != after.st_mtimespec.tv_nsec ||
        before.st_ctimespec.tv_sec != after.st_ctimespec.tv_sec || before.st_ctimespec.tv_nsec != after.st_ctimespec.tv_nsec) return nil;
    return [bytes copy];
}
void downloadComplete(Prefix *prefix, const void *keyAddress, const void *resultAddress) noexcept {
    @autoreleasepool {
    @try { try {
        auto state = prefix->owner->state;
        if (state->callbackClaimed.exchange(true)) return;
        uintptr_t result = reinterpret_cast<uintptr_t>(resultAddress);
        std::array<int32_t, 4> codes{};
        uint32_t fileType = 0;
        std::string key, repeatedKey, fileID;
        // The constructor copies primary native errors to +0/+4 and secondary
        // system errors to +8/+c. Require all zero, plus task and original IDs.
        bool matched = read(result, codes) && read(result + ResultFileType, fileType) &&
            nativeString(reinterpret_cast<uintptr_t>(keyAddress), key, 128) && key == state->taskKey &&
            nativeString(result + ResultTaskKey, repeatedKey, 128) && repeatedKey == key &&
            nativeString(result + ResultFileID, fileID, 65536) && fileID == state->fileID &&
            fileType == state->fileType && codes == std::array<int32_t, 4>{};
        dispatch_async(dispatch_get_main_queue(), ^{
            state->terminal = true;
            if (!matched || !authorized(state)) { deliver(state, nil); return; }
            // Never block a native callback thread or the login lifecycle lock
            // with disk I/O. The path is ours, never one returned by native.
            dispatch_async(dispatch_get_global_queue(QOS_CLASS_UTILITY, 0), ^{
                @autoreleasepool {
                    NSData *bytes = readDestination(state);
                    dispatch_async(dispatch_get_main_queue(), ^{
                        deliver(state, authorized(state) ? bytes : nil);
                    });
                }
            });
        });
    } catch (...) {} } @catch (NSException *) {}
    }
}
void destroyCallback(Prefix *prefix) { prefix->owner->~Callback(); }
void deleteCallback(Prefix *prefix) { delete prefix->owner; }

// The native default callback protocol consists of void no-ops for
// notifications and false-returning authentication methods. Preserve that
// behavior for unused notifications; our task has no native UI observers.
void ignoreNotification(Prefix *, ...) noexcept {}
int authentication(Prefix *prefix, uintptr_t key, uintptr_t input, uintptr_t output, uintptr_t operation) noexcept {
    @autoreleasepool {
    @try { try {
        auto state = prefix->owner->state;
        if (!state->authenticationAllowed.load()) return 0;
        __block int result = 0;
        bool current = wealWithNativeCallbackLogin(state->scope, ^(uintptr_t base) {
            if (base != state->base || !state->authenticationAllowed.load()) return;
            // Both original methods ignore this and x1, consume the string at
            // x2 and write the string at x3, returning a success integer. Their
            // account access stays inside the same-login callback guard.
            using Native = int (*)(void *, uintptr_t, uintptr_t, uintptr_t);
            result = reinterpret_cast<Native>(base + operation)(nullptr, key, input, output);
        });
        return current && state->authenticationAllowed.load() ? result : 0;
    } catch (...) { return 0; } } @catch (NSException *) { return 0; }
    }
}
int encodeAuthentication(Prefix *prefix, uintptr_t key, uintptr_t input, uintptr_t output) noexcept {
    const auto *profile = prefix->owner->state->profile;
    return profile ? authentication(prefix, key, input, output, profile->encodeAuthentication) : 0;
}
int decodeAuthentication(Prefix *prefix, uintptr_t key, uintptr_t input, uintptr_t output) noexcept {
    const auto *profile = prefix->owner->state->profile;
    return profile ? authentication(prefix, key, input, output, profile->decodeAuthentication) : 0;
}
std::shared_ptr<Prefix> makeCallback(const std::shared_ptr<State> &state) {
    auto callback = std::make_shared<Callback>();
    callback->state = state;
    callback->table.fill(reinterpret_cast<Erased>(&ignoreNotification));
    callback->table[0] = reinterpret_cast<Erased>(&destroyCallback);
    callback->table[1] = reinterpret_cast<Erased>(&deleteCallback);
    callback->table[0x20 / 8] = reinterpret_cast<Erased>(&encodeAuthentication);
    callback->table[0x28 / 8] = reinterpret_cast<Erased>(&decodeAuthentication);
    callback->table[CompleteSlot / 8] = reinterpret_cast<Erased>(&downloadComplete);
    callback->prefix.vtable = callback->table.data(); callback->prefix.owner = callback.get();
    return std::shared_ptr<Prefix>(callback, &callback->prefix);
}
void scheduleWatchdog() {
    if (watchdog) return;
    watchdog = [NSTimer scheduledTimerWithTimeInterval:0.5 repeats:YES block:^(NSTimer *) {
        @try { try {
            // Authorizers/completions may admit or cancel other tasks. Snapshot
            // keys and never hold an iterator across a client callback.
            std::vector<std::string> keys;
            for (const auto &entry : pending) keys.push_back(entry.first);
            for (const auto &key : keys) {
                auto found = pending.find(key);
                if (found == pending.end()) continue;
                auto state = found->second->owner->state;
                if (!state->delivered && (NSProcessInfo.processInfo.systemUptime >= state->deadline || !authorized(state)))
                    cancel(state);
                found = pending.find(key);
                if (found != pending.end() && state->delivered && quiescent(found->second)) pending.erase(found);
            }
            if (pending.empty()) { [watchdog invalidate]; watchdog = nil; }
        } catch (...) {} } @catch (NSException *) {}
    }];
}
bool validOriginal(const WEALNativeAttachment &o, NSUInteger limit) {
    bool image = o.origin == WEALNativeAttachmentOrigin::Image270604;
    bool video = o.origin == WEALNativeAttachmentOrigin::Video270604;
    bool file = o.origin == WEALNativeAttachmentOrigin::File270604;
    if (image && (!o.imageBase || o.imageBase != wealNativeImageDownloadBase() || o.nativeType != 3 ||
        (o.fileType != 1 && o.fileType != 2) || o.app != -1 || o.business != 0 ||
        o.chatType != (weal::room(weal::identifierBytes(o.conversation)) ? 1 : 0))) return false;
    if (video && (!o.imageBase || o.imageBase != wealNativeVideoDownloadBase() || o.nativeType != 43 ||
        o.fileType != 4 || (o.app != -1 && o.app != 11) || o.business != 0 || o.expectedBytes > 16 * 1024 * 1024 ||
        o.chatType != (weal::room(weal::identifierBytes(o.conversation)) ? 1 : 0))) return false;
    if (file && (!o.imageBase || o.imageBase != wealNativeFileDownloadBase() || o.nativeType != 49 ||
        o.fileType != 7 || o.app != -1 || o.business != 0 || !wealValidMediaFileName(o.fileName) ||
        o.expectedBytes > ([wealMediaFileContentKind(o.fileName) isEqual:@"emoticon"] ? 2U : 8U) * 1024 * 1024 ||
        o.chatType != (weal::room(weal::identifierBytes(o.conversation)) ? 1 : 0))) return false;
    return [o.scope isKindOfClass:NSDictionary.class] &&
        weal::person(weal::identifierBytes(o.scope[@"self_id"])) &&
        weal::person(weal::identifierBytes(o.sender)) && ![o.sender isEqual:o.scope[@"self_id"]] &&
        (weal::room(weal::identifierBytes(o.conversation)) || [o.sender isEqual:o.conversation]) &&
        validServerID(o.serverID) && (o.nativeType == 3 || o.nativeType == 34 || o.nativeType == 43 || o.nativeType == 47 || (file && o.nativeType == 49)) &&
        boundedString(o.fileID, 65536) && boundedString(o.aesKey, 256) && o.fileType && (image || video || file || o.app >= 0) && o.business >= 0 &&
        o.chatType >= 0 && o.expectedBytes && o.expectedBytes <= limit && limit <= ByteLimit;
}
#endif
}

uintptr_t wealNativeImageDownloadBase(void) {
#if defined(__arm64__)
    const auto *profile = preparedProfile.load();
    return profile && profile->typeOption && profile->videoPolicy ? prepared.load() : 0;
#else
    return 0;
#endif
}

uintptr_t wealNativeVideoDownloadBase(void) {
    // The image profiles also cover the separate video parameter chain.
    return wealNativeImageDownloadBase();
}

uintptr_t wealNativeFileDownloadBase(void) {
    // Shared preflight includes the separate app-attachment/parser/task chain.
    return wealNativeImageDownloadBase();
}

bool wealPrepareNativeDownloadAtStartup(const WEALCaptureImage &image) {
#if defined(__arm64__)
    if (!image.base || !image.profile || prepared.load()) return false;
    const auto *profile = weal::download::forBuild(image.profile->build);
    if (!profile) return false;
    std::array<uint8_t, 16384> bytes{};
    constexpr char hex[] = "0123456789abcdef";
    for (size_t index = 0; index < profile->functionCount; ++index) {
        const auto &span = profile->functions[index];
        if (span.bytes > bytes.size() || !wealReadOwnCaptureBytes(nullptr, image.base + span.rva, bytes.data(), span.bytes)) return false;
        unsigned char digest[32]; CC_SHA256(bytes.data(), static_cast<CC_LONG>(span.bytes), digest);
        for (size_t i = 0; i < 32; ++i)
            if (hex[digest[i] >> 4] != span.sha256[2*i] || hex[digest[i] & 15] != span.sha256[2*i+1]) return false;
    }
    preparedProfile.store(profile);
    prepared.store(image.base); return true;
#else
    (void)image; return false;
#endif
}

NSString *wealDownloadNativeAttachment(const WEALNativeAttachment &original, NSUInteger maxBytes,
    BOOL (^authorize)(void), void (^completion)(NSData *)) {
#if defined(__arm64__)
    if (!NSThread.isMainThread || !prepared.load() || !authorize || !completion ||
        !validOriginal(original, maxBytes) || !weal::outbound270390::stringABI() || !hasRoom(original.expectedBytes)) return nil;
    const auto *profile = preparedProfile.load();
    if (!profile) return nil;
    std::shared_ptr<State> state;
    @try { try {
        state = std::make_shared<State>();
        state->token = NSUUID.UUID.UUIDString;
        state->taskKey = std::string("weal-cdn-") + state->token.UTF8String;
        state->scope = [original.scope copy]; state->authorize = [authorize copy]; state->completion = [completion copy];
        state->base = prepared.load(); state->profile = profile;
        state->fileID = original.fileID; state->fileType = original.fileType;
        state->expected = original.expectedBytes; state->limit = maxBytes;
        state->deadline = NSProcessInfo.processInfo.systemUptime + 120;
        if (!authorized(state)) return nil;
        std::string pattern = std::string(NSTemporaryDirectory().fileSystemRepresentation) + "weal-cdn-XXXXXX";
        if (!mkdtemp(pattern.data())) return nil;
        state->directory = pattern;
        state->directoryFD = open(pattern.c_str(), O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC);
        struct stat directory{};
        if (state->directoryFD < 0 || fstat(state->directoryFD, &directory) || !S_ISDIR(directory.st_mode) ||
            directory.st_uid != getuid() || (directory.st_mode & 0777) != 0700) return nil;
        state->destination = pattern + "/asset";
        // Native owns its deep copy; this borrowed view and AES string need
        // survive only the synchronous Submit call below.
        Request request;
        request.string(0x40, state->taskKey); request.string(0x58, original.fileID);
        request.string(0x70, original.aesKey); request.string(0x88, state->destination);
        request.object.set(0xa0, original.fileType); request.object.set(0xa4, original.app);
        request.object.set(0xa8, original.business); request.object.set(0xdc, original.chatType);
        request.object.set(0x148, original.expectedBytes);
        // Finish client authorization before the final native guard. Client
        // code can reenter a login transition; the final guard must observe
        // that transition BEFORE submission, not only after returning from it.
        if (!authorized(state)) return nil;
        __block bool entered = false;
        __block int nativeResult = -1;
        bool sameLogin = wealWithNativeLogin(state->scope, ^(uintptr_t base, uintptr_t) {
            if (base != state->base) return;
            Request borrowed = request;
            if (original.origin == WEALNativeAttachmentOrigin::Video270604) {
                // File type 4 takes the constant flag branch, yielding 2.
                // Non-HTTP video also uses the selected image's type option
                // and live policy. Both entry points are pinned in preflight.
                // Calls happen only within the same-login guard, never in
                // preflight or XML decoding. Do not copy a UI task pointer.
                borrowed.object.set<uint32_t>(0x128, 2);
                borrowed.object.set<uint64_t>(0x120,
                    reinterpret_cast<uint64_t (*)(uint32_t)>(base + state->profile->typeOption)(4));
                borrowed.object.set<uint32_t>(0x17c,
                    reinterpret_cast<bool (*)(void)>(base + state->profile->videoPolicy)() ? 2 : 1);
            }
            if (original.origin == WEALNativeAttachmentOrigin::File270604) {
                // Ordinary app-file variant 103 explicitly selects flag 2
                // and type 7. The separate policy for variants >= 260 is
                // not part of this path; do not call a UI task.
                borrowed.object.set<uint32_t>(0x128, 2);
                borrowed.object.set<uint64_t>(0x120,
                    reinterpret_cast<uint64_t (*)(uint32_t)>(base + state->profile->typeOption)(7));
            }
            // The authorizer may reenter and admit another download. Recheck
            // both limits at the actual insertion, not only before callbacks.
            if (!hasRoom(state->expected) || state->revoked || state->delivered) return;
            auto callback = makeCallback(state);
            if (!callback || !sharedABI(callback)) return;
            // Validate shared_ptr representation before native retains it.
            Shared repr; std::memcpy(&repr, &callback, sizeof(repr));
            if (repr.object != reinterpret_cast<uintptr_t>(callback.get()) || !repr.owner || repr.owner % 8) return;
            pending.emplace(state->taskKey, callback);
            borrowed.callback(callback);
            entered = true;
            state->admitted = true; // Also retain ownership across an exception.
            nativeResult = reinterpret_cast<int (*)(const void *)>(base + state->profile->submit)(borrowed.object.bytes.data());
        });
        if (!entered) return nil;
        scheduleWatchdog();
        // Queue delivery after returning the token, even on immediate failure.
        if (!sameLogin || nativeResult != 0) dispatch_async(dispatch_get_main_queue(), ^{ cancel(state); });
        return state->token;
    } catch (...) {
        if (state && state->admitted) {
            scheduleWatchdog(); dispatch_async(dispatch_get_main_queue(), ^{ cancel(state); }); return state->token;
        }
        return nil;
    } }
    @catch (NSException *) {
        if (state && state->admitted) {
            scheduleWatchdog(); dispatch_async(dispatch_get_main_queue(), ^{ cancel(state); }); return state->token;
        }
        return nil;
    }
#else
    (void)original; (void)maxBytes; (void)authorize; (void)completion; return nil;
#endif
}

void wealCancelNativeAttachment(NSString *token) {
#if defined(__arm64__)
    if (!NSThread.isMainThread || ![token isKindOfClass:NSString.class]) return;
    @try { try {
        auto found = pending.find(std::string("weal-cdn-") + token.UTF8String);
        if (found != pending.end()) cancel(found->second->owner->state);
    } catch (...) {} } @catch (NSException *) {}
#else
    (void)token;
#endif
}
