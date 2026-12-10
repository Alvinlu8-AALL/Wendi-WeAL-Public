// Static program bytes are hashed as data. Only self-owned substitute objects
// and functions execute; no WeChat process, user data, IPC or real patching.
#include "../weal/native/macos/capture/native_sent_text.mm"
#include <cassert>
#include <cstdio>
#include <fstream>
#include <iterator>
#include <stdexcept>
#include <string>
#include <vector>

namespace {
constexpr uintptr_t fixtureBase = 0x100000000ULL;
std::array<std::vector<uint8_t>, 2> staticCode;
std::array<uint8_t, 0x260> message{};
std::array<uintptr_t, 2> shared{};
unsigned patches = 0, reads = 0, originals = 0, observations = 0;
unsigned failureAt = 0;
bool nativeThrows = false;
bool observationAllowed = true;
uint32_t nativeState = 2;
uint64_t nativeServer = UINT64_MAX;
template<class T> void put(size_t offset, T value) { std::memcpy(message.data() + offset, &value, sizeof(value)); }
void substituteUpdate(void *sender, const void *pair, uintptr_t first, uintptr_t second) {
    assert(sender == reinterpret_cast<void *>(0x1234) && pair == shared.data() && first == 1 && second == 1);
    ++originals;
    if (nativeThrows) throw std::runtime_error("owned original exception");
    put<uint32_t>(0x100, nativeState); put<uint64_t>(0xe0, nativeServer);
}
void call() { sentTextUpdated(reinterpret_cast<void *>(0x1234), shared.data(), 1, 1); }
void reset() {
    sentImage = {}; sentInstalled = false; sentHealthy = false; sentObserver = nil; originalUpdate = nullptr;
    patches = 0; reads = 0; failureAt = 0;
}
}

int wealReadOwnCaptureBytes(void *, uint64_t address, void *out, size_t length) {
    for (size_t i = 0; i < std::size(sentFunctions); ++i) {
        const auto &span = sentFunctions[i];
        if (address == fixtureBase + span.rva && length == staticCode[i].size()) {
            std::memcpy(out, staticCode[i].data(), length); return 1;
        }
    }
    ++reads;
    auto copy = [&](const void *memory, size_t size) {
        auto start = reinterpret_cast<uintptr_t>(memory);
        if (address < start || address - start > size || length > size - (address - start)) return false;
        std::memcpy(out, reinterpret_cast<const void *>(address), length); return true;
    };
    // Observation may inspect only the pointer and state/route headers here.
    // The owning session's separate decoder controls access to text.
    return copy(shared.data(), sizeof(shared)) || copy(message.data(), 0x104);
}

namespace weal {
CallsiteResult replaceCall(uintptr_t site, uintptr_t target, uintptr_t replacement) {
    ++patches;
    assert(site == fixtureBase + (patches == 1 ? 0x294323c : 0x2943994));
    assert(target == fixtureBase + 0x28e09a0 && replacement == reinterpret_cast<uintptr_t>(&sentTextUpdated));
    return failureAt == patches ? CallsiteResult::protection : CallsiteResult::installed;
}
}

int main(int argc, char **argv) { @autoreleasepool {
    assert(argc == 2);
    for (size_t i = 0; i < std::size(sentFunctions); ++i) {
        const char *name = i ? "/28e09a0.bin" : "/29426c0.bin";
        std::ifstream input(std::string(argv[1]) + name, std::ios::binary);
        assert(input.good());
        staticCode[i] = std::vector<uint8_t>(std::istreambuf_iterator<char>(input), {});
        assert(staticCode[i].size() == sentFunctions[i].bytes);
    }
    WEALCaptureImage image; image.base = fixtureBase; image.profile = &weal::capture::profiles[2];
    assert(!wealNativeSentTextAvailable() && !wealSetNativeSentTextObserver(^(uintptr_t, void *, weal_read_bytes) { abort(); }));
    staticCode[0][0] ^= 1;
    assert(wealArmNativeSentTextAtStartup(image) == weal::CallsiteResult::unsupported && !patches);
    staticCode[0][0] ^= 1;
    failureAt = 2;
    assert(wealArmNativeSentTextAtStartup(image) == weal::CallsiteResult::protection && patches == 2);
    assert(!wealNativeSentTextAvailable() && !wealSetNativeSentTextObserver(^(uintptr_t, void *, weal_read_bytes) { abort(); }));
    assert(wealArmNativeSentTextAtStartup(image) == weal::CallsiteResult::occupied);
    reset();
    assert(wealArmNativeSentTextAtStartup(image) == weal::CallsiteResult::installed && patches == 2);
    assert(wealNativeSentTextAvailable() && wealArmNativeSentTextAtStartup(image) == weal::CallsiteResult::occupied);
    originalUpdate = substituteUpdate;
    shared = {reinterpret_cast<uintptr_t>(message.data()), 0x123456};
    put<uintptr_t>(0, fixtureBase + 0x89712a8); put<uint32_t>(0xc, 1);
    call(); assert(originals == 1 && !observations && !reads); // no subscription reads no object fields
    assert(wealSetNativeSentTextObserver(^(uintptr_t base, void *object, weal_read_bytes reader) {
        assert(base == fixtureBase && object == message.data() && reader == wealReadOwnCaptureBytes);
        if (!observationAllowed) return;
        assert(originals > observations); uint32_t state = 0; uint64_t server = 0;
        assert(reader(nullptr, reinterpret_cast<uintptr_t>(object) + 0x100, &state, 4) && state == nativeState);
        assert(reader(nullptr, reinterpret_cast<uintptr_t>(object) + 0xe0, &server, 8) && server == nativeServer);
        ++observations;
    }));
    call(); assert(originals == 2 && observations == 1);
    // Status/type/routing filtering belongs to the session's scoped decoder;
    // the forwarding hook must not read those fields before its authorization.
    for (uint32_t state : {1u, 5u}) { nativeState = state; call(); }
    assert(observations == 3);
    nativeState = 2; nativeServer = 0; call(); assert(observations == 4);
    nativeServer = UINT64_MAX; put<uint32_t>(0xc, 49); call(); assert(observations == 5);
    put<uint32_t>(0xc, 1); put<uintptr_t>(0, 0); call(); assert(observations == 6);
    put<uintptr_t>(0, fixtureBase + 0x89712a8);
    observationAllowed = false; reads = 0;
    call(); assert(observations == 6 && reads == 1); // shared pointer only, no Message headers
    observationAllowed = true;
    assert(wealSetNativeSentTextObserver(^(uintptr_t, void *, weal_read_bytes) { ++observations; throw std::runtime_error("owned observer exception"); }));
    call(); assert(observations == 7);
    assert(wealSetNativeSentTextObserver(^(uintptr_t, void *, weal_read_bytes) { ++observations; @throw [NSException exceptionWithName:@"Fixture" reason:@"owned observer" userInfo:nil]; }));
    call(); assert(observations == 8);
    nativeThrows = true;
    try { call(); assert(false); } catch (const std::runtime_error &) {}
    assert(observations == 8); nativeThrows = false;
    wealStopNativeSentTextObserver(); reads = 0;
    call(); assert(observations == 8 && !reads && originals == 12);
    puts("native sent text: two reviewed callsites, original-first, permission-before-headers and exception behavior passed; self-owned execution only");
} }
