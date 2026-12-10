// Exercise our real download adapter with owned callbacks/files/functions only.
// Never load WeChat or use an actual account, message, CDN key or network.
#import "../weal/native/macos/capture/native_download.mm"
#include <cstdio>

namespace {
constexpr uintptr_t fixtureBase = 0x100000000ULL;
NSDictionary *fixtureScope = nil;
unsigned checks = 0, submits = 0, cancels = 0, authCalls = 0;
uint32_t activeBuild = 0, expectedType = 0;
bool loggedIn = true, deferCompletion = false;
std::string submittedKey;
std::vector<std::pair<uintptr_t, size_t>> regions;
void expect(bool value, const char *name) {
    if (!value) { std::fprintf(stderr, "FAILED: %s\n", name); std::exit(1); }
    ++checks;
}
template<class T> void own(T &value) { regions.emplace_back(reinterpret_cast<uintptr_t>(&value), sizeof(value)); }
void ownString(std::string &value) { regions.emplace_back(reinterpret_cast<uintptr_t>(value.data()), value.size() + 1); }
template<class T> T at(const void *object, size_t offset) {
    T value{}; std::memcpy(&value, static_cast<const uint8_t *>(object) + offset, sizeof(value)); return value;
}
std::string stringAt(const void *object, size_t offset) {
    std::array<uint8_t, 24> header{};
    std::memcpy(header.data(), static_cast<const uint8_t *>(object) + offset, header.size());
    if (!(header[23] & 128)) return std::string(reinterpret_cast<const char *>(header.data()), header[23]);
    return std::string(reinterpret_cast<const char *>(at<uintptr_t>(header.data(), 0)), at<size_t>(header.data(), 8));
}
template<uint32_t Build> uint64_t fixtureOption(uint32_t type) {
    expect(activeBuild == Build && (type == 4 || type == 7), "versioned type-option entry");
    return uint64_t(Build) * 16 + type;
}
template<uint32_t Build> bool fixturePolicy() {
    expect(activeBuild == Build, "versioned video-policy entry");
    return Build == 270645;
}
template<uint32_t Build> int fixtureAuth(void *, uintptr_t, uintptr_t input, uintptr_t output) {
    expect(activeBuild == Build, "versioned authentication entry"); ++authCalls;
    *reinterpret_cast<std::string *>(output) = *reinterpret_cast<const std::string *>(input);
    return 1;
}
template<uint32_t Build> int fixtureCancel(const std::string *key) {
    expect(activeBuild == Build && *key == submittedKey, "cancel targets the admitted task");
    ++cancels; return 0;
}
template<uint32_t Build> int fixtureSubmit(const void *request) {
    ++submits;
    expect(activeBuild == Build, "versioned synchronous submit entry");
    uint32_t type = at<uint32_t>(request, 0xa0);
    expect(type == expectedType && at<uint64_t>(request, 0x148) == 4, "request type and expected bytes");
    expect(stringAt(request, 0x58) == "synthetic-cdn-id" && stringAt(request, 0x70) == "synthetic-aes-key",
        "original fields survive borrowed request copy");
    expect(at<int32_t>(request, 0xa4) == -1 && at<int32_t>(request, 0xa8) == 0 &&
        at<uint32_t>(request, 0x170) == 0x20000 && at<uint32_t>(request, 0x1a0) == 30,
        "reviewed request defaults preserved");
    if (type == 4 || type == 7) {
        expect(at<uint64_t>(request, 0x120) == uint64_t(Build) * 16 + type && at<uint32_t>(request, 0x128) == 2,
            "video and file obtain options through selected profile");
        if (type == 4) expect(at<uint32_t>(request, 0x17c) == (Build == 270645 ? 2 : 1), "live video policy copied");
    }
    submittedKey = stringAt(request, 0x40);
    Prefix *callback = reinterpret_cast<Prefix *>(at<uintptr_t>(request, 0));
    std::string input = "owned-auth-input", output;
    using Auth = int (*)(Prefix *, uintptr_t, uintptr_t, uintptr_t);
    for (size_t slot : {0x20U, 0x28U}) {
        output.clear();
        auto invoke = reinterpret_cast<Auth>(callback->vtable[slot / 8]);
        expect(invoke(callback, 0, reinterpret_cast<uintptr_t>(&input), reinterpret_cast<uintptr_t>(&output)) == 1 && output == input,
            "owned authentication callback round trip");
    }
    if (deferCompletion) return 0;
    std::string destination = stringAt(request, 0x88);
    int fd = open(destination.c_str(), O_WRONLY | O_CREAT | O_EXCL, 0600);
    expect(fd >= 0 && write(fd, "DATA", 4) == 4, "owned destination written");
    if (fd >= 0) close(fd);
    Object<ResultSize> result;
    std::string key = submittedKey, fileID = "synthetic-cdn-id";
    result.set<uint32_t>(ResultFileType, type);
    std::memcpy(result.bytes.data() + ResultTaskKey, &key, sizeof(key));
    std::memcpy(result.bytes.data() + ResultFileID, &fileID, sizeof(fileID));
    regions.clear(); own(result); own(key); own(fileID); ownString(key); ownString(fileID);
    reinterpret_cast<void (*)(Prefix *, const void *, const void *)>(callback->vtable[CompleteSlot / 8])(callback, &key, &result);
    regions.clear(); return 0;
}
void drain(bool (^finished)(void)) {
    NSTimeInterval deadline = NSProcessInfo.processInfo.systemUptime + 3;
    while (!finished() && NSProcessInfo.processInfo.systemUptime < deadline)
        [NSRunLoop.currentRunLoop runUntilDate:[NSDate dateWithTimeIntervalSinceNow:0.01]];
    expect(finished(), "owned async callback and registry cleanup finish");
}
template<uint32_t Build> void runVersion(weal::capture::Build build) {
    auto profile = *weal::download::forBuild(build);
    expect(profile.typeOption && profile.videoPolicy && profile.functionCount, "reviewed version has all download entries");
    profile.submit = reinterpret_cast<uintptr_t>(&fixtureSubmit<Build>) - fixtureBase;
    profile.cancel = reinterpret_cast<uintptr_t>(&fixtureCancel<Build>) - fixtureBase;
    profile.encodeAuthentication = profile.decodeAuthentication = reinterpret_cast<uintptr_t>(&fixtureAuth<Build>) - fixtureBase;
    profile.typeOption = reinterpret_cast<uintptr_t>(&fixtureOption<Build>) - fixtureBase;
    profile.videoPolicy = reinterpret_cast<uintptr_t>(&fixturePolicy<Build>) - fixtureBase;
    activeBuild = Build; preparedProfile.store(&profile); prepared.store(fixtureBase);
    expect(wealNativeImageDownloadBase() == fixtureBase && wealNativeVideoDownloadBase() == fixtureBase &&
        wealNativeFileDownloadBase() == fixtureBase, "prepared original adapters select this image");
    WEALNativeAttachment original;
    original.imageBase = fixtureBase; original.scope = fixtureScope;
    original.conversation = original.sender = @"wxid_fixture_peer"; original.serverID = @"18446744073709551614";
    original.fileID = "synthetic-cdn-id"; original.aesKey = "synthetic-aes-key"; original.expectedBytes = 4;
    original.fileName = @"合成附件.pdf";
    for (uint32_t type : {1U, 2U, 4U, 7U}) {
        expectedType = type;
        original.origin = type == 7 ? WEALNativeAttachmentOrigin::File270604 :
            (type == 4 ? WEALNativeAttachmentOrigin::Video270604 : WEALNativeAttachmentOrigin::Image270604);
        original.nativeType = type == 7 ? 49 : (type == 4 ? 43 : 3); original.fileType = type;
        __block unsigned delivered = 0; __block NSData *bytes = nil;
        NSString *token = wealDownloadNativeAttachment(original, 1024, ^BOOL { return YES; }, ^(NSData *value) {
            ++delivered; bytes = value;
        });
        expect(token.length && delivered == 0, "admission returns before asynchronous delivery");
        drain(^bool { return delivered && pending.empty(); });
        expect(delivered == 1 && [bytes isEqualToData:[NSData dataWithBytes:"DATA" length:4]], "exact file bytes delivered once");
    }
    deferCompletion = true;
    __block unsigned delivered = 0;
    NSString *token = wealDownloadNativeAttachment(original, 1024, ^BOOL { return YES; }, ^(NSData *value) {
        ++delivered; expect(value == nil, "cancel does not claim download success");
    });
    expect(token.length && delivered == 0, "deferred native task admitted");
    wealCancelNativeAttachment(token);
    drain(^bool { return delivered && pending.empty(); });
    expect(delivered == 1, "cancel delivers once"); deferCompletion = false;
    prepared.store(0); preparedProfile.store(nullptr);
}
}

int wealReadOwnCaptureBytes(void *, uint64_t address, void *output, size_t count) {
    for (const auto &region : regions) {
        if (address >= region.first && address - region.first <= region.second && count <= region.second - (address - region.first)) {
            std::memcpy(output, reinterpret_cast<const void *>(address), count); return 1;
        }
    }
    return 0;
}
bool wealWithNativeLogin(NSDictionary *scope, void (^operation)(uintptr_t, uintptr_t)) {
    if (!loggedIn || ![scope isEqual:fixtureScope]) return false;
    operation(fixtureBase, 0); return true;
}
bool wealWithNativeCallbackLogin(NSDictionary *scope, void (^operation)(uintptr_t)) {
    if (!loggedIn || ![scope isEqual:fixtureScope]) return false;
    operation(fixtureBase); return true;
}

int main() { @autoreleasepool {
#if defined(__arm64__)
    fixtureScope = @{@"self_id":@"wxid_fixture_self", @"login_session_id":@"fixture-login"};
    expect(!weal::download::forBuild(weal::capture::Build::v270390)->typeOption, "legacy image does not gain unreviewed original adapters");
    runVersion<270604>(weal::capture::Build::v270604);
    runVersion<270645>(weal::capture::Build::v270645);
    expect(submits == 10 && cancels == 2 && authCalls == 20 && pending.empty(), "all owned tasks accounted for");
    std::printf("{\"checks\":%u,\"builds\":2,\"submits\":%u,\"synthetic_only\":true,\"wechat_loaded\":false,\"network_used\":false}\n", checks, submits);
#else
    std::printf("{\"supported\":false}\n");
#endif
    return 0;
} }
