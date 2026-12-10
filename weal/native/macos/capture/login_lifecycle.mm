#import "login_lifecycle.h"
#import "network_capture.h"
#include "../identifiers.h"
#include <CommonCrypto/CommonDigest.h>
#include <array>
#include <cstring>
#include <libproc.h>
#include <mutex>
#include <os/log.h>
#include <pthread.h>
#include <unistd.h>

namespace {
std::recursive_mutex lifecycleLock;
void (^endedObserver)(NSDictionary *);
#if defined(__arm64__)
uintptr_t imageBase = 0, root = 0, context = 0;
const weal::capture::LoginLayout *layout = nullptr;
bool armed = false, attempted = false;
std::array<uint8_t, 16> generation{};
NSDictionary *cachedScope;
using Unary = void (*)(void *);
using Binary = void (*)(void *, void *);
Unary memoryGuard = nullptr, endContext = nullptr;
Binary finishContext = nullptr;

void loginStage(const char *stage) {
    static os_log_t log = os_log_create("org.wendi.public.weal.native", "login");
    os_log_with_type(log, OS_LOG_TYPE_DEFAULT, "%{public}s", stage);
}
NSDictionary *loginSnapshotUnavailable(const char *reason) {
    // Called under lifecycleLock. Report transitions only, without account
    // identifiers, process addresses or contents read from the client.
    static const char *previous = nullptr;
    if (!previous || std::strcmp(previous, reason) != 0) {
        loginStage(reason);
        previous = reason;
    }
    return nil;
}
template<typename T> bool read(uintptr_t address, T &value) {
    return wealReadOwnCaptureBytes(nullptr, address, &value, sizeof(value));
}
bool imageFunction(uintptr_t base, uintptr_t offset, size_t length, const char *hash) {
    std::array<uint8_t, 1288> bytes{};
    if (length > bytes.size() || !wealReadOwnCaptureBytes(nullptr, base + offset, bytes.data(), length)) return false;
    unsigned char digest[CC_SHA256_DIGEST_LENGTH];
    CC_SHA256(bytes.data(), static_cast<CC_LONG>(length), digest);
    constexpr char hex[] = "0123456789abcdef";
    for (size_t i = 0; i < sizeof(digest); ++i)
        if (hex[digest[i] >> 4] != hash[i * 2] || hex[digest[i] & 15] != hash[i * 2 + 1]) return false;
    return true;
}
bool currentContext(uintptr_t expectedRoot, uintptr_t expectedContext) {
    uintptr_t actualRoot = 0, table = 0, actualContext = 0, loginTable = 0;
    uint8_t live = 0;
    return layout && expectedRoot && expectedContext &&
        read(imageBase + layout->rootGlobal, actualRoot) && actualRoot == expectedRoot &&
        read(actualRoot, table) && table == imageBase + layout->rootTable &&
        read(actualRoot + layout->context, actualContext) && actualContext == expectedContext &&
        read(actualContext, loginTable) && loginTable == imageBase + layout->loginTable &&
        read(actualContext + layout->live, live) && live == 1;
}
// Each site calls this BEFORE the observed native mutation. Do not call an IPC
// observer under lifecycleLock: message callbacks take the session lock first.
void invalidate(uintptr_t expectedContext, uintptr_t nextRoot) {
    NSDictionary *old;
    void (^notify)(NSDictionary *);
    {
        std::lock_guard<std::recursive_mutex> lock(lifecycleLock);
        if (expectedContext && context != expectedContext) return;
        old = cachedScope; cachedScope = nil;
        context = 0; generation.fill(0); root = nextRoot;
        notify = endedObserver;
    }
    if (old && notify) {
        @try { try { notify(old); } catch (...) {} } @catch (NSException *) {}
    }
}
void replacingContext(void *app) {
    loginStage("context-replacing");
    @autoreleasepool { invalidate(0, reinterpret_cast<uintptr_t>(app)); }
    memoryGuard(app);
}
void clearingContext(void *app) {
    loginStage("context-clearing");
    @autoreleasepool { invalidate(0, 0); }
    memoryGuard(app);
}
void endingContext(void *login) {
    loginStage("context-ending");
    @autoreleasepool { invalidate(reinterpret_cast<uintptr_t>(login), 0); }
    endContext(login);
}
void installedContext(void *login, void *parameter) {
    // Forward first. An exception keeps the generation invalid and propagates
    // exactly as it did before interception. x0's result is unused at this site.
    finishContext(login, parameter);
    std::lock_guard<std::recursive_mutex> lock(lifecycleLock);
    if (!armed || context || !currentContext(root, reinterpret_cast<uintptr_t>(login))) {
        loginStage("context-install-unconfirmed");
        return;
    }
    context = reinterpret_cast<uintptr_t>(login);
    arc4random_buf(generation.data(), generation.size());
    generation[6] = (generation[6] & 15) | 0x40;
    generation[8] = (generation[8] & 63) | 0x80;
    loginStage("context-installed");
}
NSString *accountID(uintptr_t login) {
    // Both pinned login vtables' +0x18 accessor returns the account string.
    // Copy the value while our pre-teardown hook cannot return past invalidation.
    std::array<uint8_t, 24> first{}, second{};
    if (!layout || !read(login + layout->account, first)) return nil;
    uintptr_t address = login + layout->account;
    uint64_t size = first[23], capacity = 23;
    if (first[23] & 0x80) {
        std::memcpy(&address, first.data(), 8);
        std::memcpy(&size, first.data() + 8, 8);
        std::memcpy(&capacity, first.data() + 16, 8);
        capacity &= 0x7fffffffffffffffULL;
    }
    std::array<char, 128> value{};
    if (!size || size >= value.size() || size >= capacity ||
        !wealReadOwnCaptureBytes(nullptr, address, value.data(), size + 1) || value[size] ||
        !weal::person({value.data(), static_cast<size_t>(size)}) ||
        !read(login + layout->account, second) || first != second) return nil;
    return [[NSString alloc] initWithBytes:value.data() length:size encoding:NSASCIIStringEncoding];
}
#endif
}

weal::CallsiteResult wealArmLoginLifecycleAtStartup(const WEALCaptureImage &image) {
#if defined(__arm64__)
    std::lock_guard<std::recursive_mutex> lock(lifecycleLock);
    if (attempted) return weal::CallsiteResult::occupied;
    if (!image.base || !image.profile || !pthread_main_np()) return weal::CallsiteResult::invalid;
    const auto &selected = image.profile->login;
    // Full original disk slice was pinned by the caller. Also reject modified
    // mapped functions before installing any of these four call-site wrappers.
    for (const auto &function : selected.functions)
        if (!imageFunction(image.base, function.rva, function.bytes, function.sha256))
            return weal::CallsiteResult::unsupported;
    attempted = true;
    imageBase = image.base;
    layout = &selected;
    memoryGuard = reinterpret_cast<Unary>(imageBase + selected.memoryGuard);
    endContext = reinterpret_cast<Unary>(imageBase + selected.endContext);
    finishContext = reinterpret_cast<Binary>(imageBase + selected.finishContext);
    const struct { uintptr_t site, original, replacement; } sites[] = {
        {selected.replacing, selected.memoryGuard, reinterpret_cast<uintptr_t>(&replacingContext)},
        {selected.clearing, selected.memoryGuard, reinterpret_cast<uintptr_t>(&clearingContext)},
        {selected.ending, selected.endContext, reinterpret_cast<uintptr_t>(&endingContext)},
        {selected.installed, selected.finishContext, reinterpret_cast<uintptr_t>(&installedContext)},
    };
    for (const auto &site : sites) {
        auto result = weal::replaceCall(imageBase + site.site, imageBase + site.original, site.replacement);
        // Earlier installed wrappers keep forwarding but cannot publish scope
        // after a partial failure. Their code remains pinned by the loader.
        if (result != weal::CallsiteResult::installed) return result;
    }
    armed = true;
    return weal::CallsiteResult::installed;
#else
    (void)image;
    return weal::CallsiteResult::unsupported;
#endif
}

bool wealLoginLifecycleArmed(void) {
#if defined(__arm64__)
    std::lock_guard<std::recursive_mutex> lock(lifecycleLock);
    return armed;
#else
    return false;
#endif
}

NSDictionary *wealNativeLoginSnapshot(void) {
#if defined(__arm64__)
    std::lock_guard<std::recursive_mutex> lock(lifecycleLock);
    if (!armed) return loginSnapshotUnavailable("snapshot-unarmed");
    if (!root) return loginSnapshotUnavailable("snapshot-root-unobserved");
    if (!context) return loginSnapshotUnavailable("snapshot-context-unobserved");
    if (!currentContext(root, context)) return loginSnapshotUnavailable("snapshot-context-mismatch");
    NSString *account = accountID(context);
    if (!account) return loginSnapshotUnavailable("snapshot-account-invalid");
    if (!currentContext(root, context)) return loginSnapshotUnavailable("snapshot-context-changed");
    if (cachedScope) return [cachedScope[@"self_id"] isEqual:account] ? cachedScope : nil;
    struct proc_bsdinfo process = {};
    if (proc_pidinfo(getpid(), PROC_PIDTBSDINFO, 0, &process, sizeof(process)) != sizeof(process))
        return loginSnapshotUnavailable("snapshot-process-unavailable");
    NSString *epoch = [[[NSUUID alloc] initWithUUIDBytes:generation.data()] UUIDString].lowercaseString;
    cachedScope = @{@"self_id":account, @"login_session_id":epoch,
        @"desktop_instance":@{@"pid":@(getpid()),
            @"started_us":@(process.pbi_start_tvsec * 1000000ULL + process.pbi_start_tvusec)}};
    loginStage("snapshot-ready");
    return cachedScope;
#else
    return nil;
#endif
}

void wealSetLoginEndedObserver(void (^observer)(NSDictionary *scope)) {
    if (!NSThread.isMainThread) return;
    std::lock_guard<std::recursive_mutex> lock(lifecycleLock);
    endedObserver = [observer copy];
}


bool wealWithNativeLogin(NSDictionary *scope, void (^operation)(uintptr_t, uintptr_t)) {
#if defined(__arm64__)
    if (!NSThread.isMainThread || !scope || !operation) return false;
    std::lock_guard<std::recursive_mutex> lock(lifecycleLock);
    if (!armed || !cachedScope || ![scope isEqual:cachedScope] || !currentContext(root, context)) return false;
    operation(imageBase, root);
    return cachedScope && [scope isEqual:cachedScope] && currentContext(root, context);
#else
    (void)scope; (void)operation;
    return false;
#endif
}

bool wealWithNativeCallbackLogin(NSDictionary *scope, void (^operation)(uintptr_t)) {
#if defined(__arm64__)
    if (!scope || !operation) return false;
    std::unique_lock<std::recursive_mutex> lock(lifecycleLock, std::try_to_lock);
    if (!lock.owns_lock() || !armed || !cachedScope || ![scope isEqual:cachedScope] || !currentContext(root, context)) return false;
    operation(imageBase);
    return cachedScope && [scope isEqual:cachedScope] && currentContext(root, context);
#else
    (void)scope; (void)operation; return false;
#endif
}
