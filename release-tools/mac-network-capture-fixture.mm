// Exercises only this executable's call site and memory. No WeChat process is opened.
#import "../weal/native/macos/capture/network_capture.h"
#import "../weal/native/macos/capture/image_profile.h"
#import "../weal/native/macos/capture/event_stream.h"
#include <array>
#include <cassert>
#include <ctime>
#include <cstring>
#include <string>
#include <vector>
#include <poll.h>
#include <unistd.h>
#include <stdexcept>
#include <sys/socket.h>

#if defined(__arm64__)
extern "C" void fixtureNetworkConstructor(void *, int);
extern "C" void fixtureNetworkCall(void);
extern "C" void fixtureFinalize(void *, int);
extern "C" unsigned fixtureForwardedCount(void);
static std::vector<std::string> received;
static WEALCapturedEventStream *stream;
static int observerException = 0;
constexpr uint64_t fixtureBase = 0x100000000;
static std::string account = "fixture_self";
static uintptr_t table[6] = {};
static uintptr_t context[1] = {reinterpret_cast<uintptr_t>(table)};
static void *currentContext() { return context; }
static const void *currentAccount(void *) { return &account; }

static void receiveMessage(uintptr_t image, void *message, int mode, weal_read_bytes reader) {
    if (observerException == 1) throw std::runtime_error("synthetic observer failure");
    if (observerException == 2) [NSException raise:@"SyntheticObserverFailure" format:@"owned fixture"];
    weal_receive_request request = {1, sizeof(request), "arm64",
        "9beeba8587f6b342a459e7e583d662859da2a701268787967f849f17dfc00596", "270390", 0,
        image, reinterpret_cast<uint64_t>(message), static_cast<uint32_t>(mode),
        static_cast<uint64_t>(time(nullptr)), "fixture_self", reader, nullptr};
    std::array<char, 262144> output;
    size_t length = 0;
    auto allow = [](void *, const char *chat) { return std::strcmp(chat, "fixture_peer") == 0 ||
        std::strcmp(chat, "fixture@chatroom") == 0 ? 1 : 0; };
    if (weal_mac_receive_decode_matching(&request, allow, nullptr, output.data(), output.size(), &length) == WEAL_RECEIVE_OK) {
        received.emplace_back(output.data(), length);
        if (stream) assert([stream enqueueEvent:[NSData dataWithBytes:output.data() length:length]]);
    }
}

static void inlineString(std::array<uint8_t, 0x278> &message, size_t offset, const char *value) {
    size_t length = std::strlen(value);
    assert(length <= 22);
    std::memcpy(message.data() + offset, value, length);
    message[offset + 23] = static_cast<uint8_t>(length);
}
static auto message(const char *chat, const char *account, const char *body, uint64_t id) {
    std::array<uint8_t, 0x278> value = {};
    uint64_t table = fixtureBase + 0x9799028;
    uint32_t type = 1, created = static_cast<uint32_t>(time(nullptr));
    std::memcpy(value.data(), &table, sizeof(table));
    std::memcpy(value.data() + 0xc, &type, sizeof(type));
    std::memcpy(value.data() + 0xf8, &id, sizeof(id));
    std::memcpy(value.data() + 0x114, &created, sizeof(created));
    inlineString(value, 0x18, chat);
    inlineString(value, 0x30, account);
    inlineString(value, 0x130, body);
    return value;
}
#endif

// Replaces image_profile.mm at link time, while all callback and account reads
// use the production network_capture.mm implementation.
bool wealFindCaptureImage(WEALCaptureImage &image) {
#if defined(__arm64__)
    image = {fixtureBase, reinterpret_cast<uintptr_t>(&fixtureNetworkCall),
        reinterpret_cast<uintptr_t>(&fixtureFinalize), reinterpret_cast<uintptr_t>(&currentContext),
        reinterpret_cast<uintptr_t>(table), reinterpret_cast<uintptr_t>(&currentAccount), &weal::capture::profiles[0]};
    return true;
#else
    (void)image;
    return false;
#endif
}

int main(void) {
    @autoreleasepool {
        assert(wealReadOwnCaptureBytes(nullptr, 1, nullptr, 1) == 0);
#if defined(__arm64__)
        NSString *socketArgument = NSProcessInfo.processInfo.environment[@"WEAL_CAPTURE_FIXTURE_SOCKET"];
        int descriptor = socketArgument ? socketArgument.intValue : -1;
        if (descriptor >= 0) {
            assert(![[WEALCapturedEventStream alloc] initWithSocket:descriptor peerPID:getppid() + 1]);
            stream = [[WEALCapturedEventStream alloc] initWithSocket:descriptor peerPID:getppid()];
            assert(stream);
        }
        table[5] = reinterpret_cast<uintptr_t>(&currentAccount);
        assert(wealPrepareNetworkCapture());
        assert([wealReadNativeCaptureAccount() isEqual:@"fixture_self"]);
        account = "fixture_account_with_a_long_native_wechat_identifier";
        assert([wealReadNativeCaptureAccount() isEqual:@(account.c_str())]);
        account = "invalid identifier";
        assert(!wealReadNativeCaptureAccount());
        account = "fixture_self";
        auto site = reinterpret_cast<uintptr_t>(&fixtureNetworkCall);
        auto original = reinterpret_cast<uintptr_t>(&fixtureFinalize);
        assert(weal::replaceCall(site, original + 4, original) == weal::CallsiteResult::occupied);
        auto callback = ^(uintptr_t image, void *message, int mode, weal_read_bytes reader) {
            receiveMessage(image, message, mode, reader);
        };
        auto attached = wealInstallNetworkCapture(callback);
        if (attached != weal::CallsiteResult::installed) fprintf(stderr, "callsite result %d\n", static_cast<int>(attached));
        assert(attached == weal::CallsiteResult::installed);
        assert(wealInstallNetworkCapture(callback) == weal::CallsiteResult::occupied);
        const char *chats[] = {"fixture_peer", "fixture@chatroom", "unselected", "fixture_peer", "fixture_peer"};
        for (unsigned i = 0; i < 5; ++i) {
            auto value = message(chats[i], i == 3 ? "other_account" : "fixture_self",
                i == 1 ? "member:\nhello" : "hello", 740010000000000011ULL + i);
            fixtureNetworkConstructor(value.data(), i == 4 ? 0 : 1);
            assert(value[0x130] == 0);
        }
        assert(fixtureForwardedCount() == 5 && received.size() == 2);
        for (observerException = 1; observerException <= 2; ++observerException) {
            auto exceptional = message("fixture_peer", "fixture_self", "observer throws", 740010000000000019ULL);
            fixtureNetworkConstructor(exceptional.data(), 1);
            assert(exceptional[0x130] == 0);
        }
        wealStopNetworkCapture();
        auto last = message("fixture_peer", "fixture_self", "not observed", 740010000000000020ULL);
        fixtureNetworkConstructor(last.data(), 1);
        assert(fixtureForwardedCount() == 8 && received.size() == 2);
        __block unsigned resumed = 0;
        assert(wealSetNetworkCaptureObserver(^(uintptr_t image, void *, int mode, weal_read_bytes) {
            assert(image == fixtureBase && mode == 1);
            resumed++;
        }));
        auto resumedMessage = message("fixture_peer", "fixture_self", "resumed observer", 740010000000000021ULL);
        fixtureNetworkConstructor(resumedMessage.data(), 1);
        assert(resumed == 1 && fixtureForwardedCount() == 9);
        wealStopNetworkCapture();
        // A stalled local peer must not leave an unbounded queue on a captured-message thread.
        int slow[2];
        assert(socketpair(AF_UNIX, SOCK_STREAM, 0, slow) == 0);
        WEALCapturedEventStream *bounded = [[WEALCapturedEventStream alloc] initWithSocket:slow[0] peerPID:getpid()];
        assert(bounded);
        NSData *large = [NSMutableData dataWithLength:32768];
        bool refused = false;
        for (unsigned i = 0; i < 256; ++i) {
            if (![bounded enqueueEvent:large]) { refused = true; break; }
        }
        assert(refused);
        close(slow[0]);
        close(slow[1]);
        NSMutableArray *rows = [NSMutableArray new];
        for (const auto &item : received) {
            NSData *bytes = [NSData dataWithBytes:item.data() length:item.size()];
            NSDictionary *row = [NSJSONSerialization JSONObjectWithData:bytes options:0 error:nullptr];
            assert(row);
            [rows addObject:row];
        }
        assert([rows[0][@"message_id"] isEqual:@"740010000000000011"]);
        assert([rows[1][@"message_id"] isEqual:@"740010000000000012"]);
        assert([rows[1][@"sender_wxid"] isEqual:@"member"]);
        NSDictionary *report = @{@"intercepted_callsite_in_owned_process":@YES, @"original_calls":@(fixtureForwardedCount()),
            @"captured_originals":rows, @"official_wechat_accessed":@NO,
            @"native_account_cases":@3, @"socket_connected":@(stream != nil)};
        if (stream) {
            pollfd readable = {descriptor, POLLIN, 0};
            assert(poll(&readable, 1, 5000) == 1);
            char acknowledged = 0;
            assert(read(descriptor, &acknowledged, 1) == 1 && acknowledged == 'Y');
            [stream close];
        }
        NSData *json = [NSJSONSerialization dataWithJSONObject:report options:0 error:nullptr];
        fwrite(json.bytes, 1, json.length, stdout);
        puts("");
#else
        assert(!wealPrepareNetworkCapture());
        assert(!wealReadNativeCaptureAccount());
        assert(!wealSetNetworkCaptureObserver(^(uintptr_t, void *, int, weal_read_bytes) {}));
        assert(wealInstallNetworkCapture(^(uintptr_t, void *, int, weal_read_bytes) {}) == weal::CallsiteResult::unsupported);
        assert(weal::replaceCall(1, 2, 3) == weal::CallsiteResult::unsupported);
        puts("{\"architecture\":\"x86_64\",\"capture_supported\":false}");
#endif
    }
}
