// Owned functions, buffers and scope only. Never prepare or bind a vendor image.
#include "../weal/native/macos/capture/native_emoticon_cache.mm"
#import <ImageIO/ImageIO.h>
#include <cassert>
#include <cstdio>
#include <cstdlib>
#include <stdexcept>

namespace {
struct FixtureCounts {
    unsigned scheduled = 0, completed = 0, materials = 0, materialDrops = 0,
        resourceCalls = 0, resourceDrops = 0, weakDrops = 0, copies = 0;
};
struct FixtureControl { uintptr_t *vtable = nullptr; int64_t shared = 0, weak = 0; };
enum class EndAt { Never, BeforeJob, AfterMaterial, AfterResource, DuringCopy, BeforeCompletion };
enum class EndKind { Permission, Login };

FixtureCounts counts;
FixtureControl owner;
uintptr_t ownerTable[3]{};
std::vector<unsigned char> wire;
std::vector<std::string> releases;
NSDictionary *fixtureScope;
uintptr_t contextBase = 0x100000000;
bool authorized = true, current = true, available = true, copySucceeds = true;
bool hasObject = true, hasOwner = true, hasPointer = true, longMaterial = false, resourceThrows = false;
bool converted = false;
uint32_t sourceType = 47;
size_t materialSize = 16, reportedSize = 0;
EndAt endAt = EndAt::Never;
EndKind endKind = EndKind::Permission;
unsigned checks = 0, cases = 0;
NSString *expectedMD5;

void expect(bool ok, const char *label) {
    ++checks;
    if (!ok) { std::fprintf(stderr, "%s\n", label); std::abort(); }
}
void end(EndAt stage) {
    if (endAt != stage) return;
    if (endKind == EndKind::Permission) authorized = false;
    else current = false;
}
unsigned char materialByte(size_t i) { return static_cast<unsigned char>(0x61 + i % 23); }
NativeString fixtureMaterial() {
    ++counts.materials;
    NativeString result;
    if (longMaterial) {
        auto *owned = static_cast<unsigned char *>(std::malloc(materialSize + 1));
        assert(owned);
        for (size_t i = 0; i < materialSize; ++i) owned[i] = materialByte(i);
        owned[materialSize] = 0;
        const uint64_t pointer = reinterpret_cast<uintptr_t>(owned), length = materialSize;
        const uint64_t capacity = (1ULL << 63) | (materialSize + 1);
        std::memcpy(result.bytes, &pointer, 8); std::memcpy(result.bytes + 8, &length, 8);
        std::memcpy(result.bytes + 16, &capacity, 8);
    } else {
        assert(materialSize <= 22);
        for (size_t i = 0; i < materialSize; ++i) result.bytes[i] = materialByte(i);
        result.bytes[23] = static_cast<unsigned char>(materialSize);
    }
    end(EndAt::AfterMaterial);
    return result;
}
void fixtureMaterialDestroy(NativeString *value) {
    ++counts.materialDrops; releases.push_back("material");
    if (value->bytes[23] & 128) {
        uintptr_t pointer = 0; std::memcpy(&pointer, value->bytes, 8);
        std::free(reinterpret_cast<void *>(pointer));
    }
    std::memset(value->bytes, 0, sizeof(value->bytes));
}
Shared fixtureResource(const std::string *identifier, const NativeString *material, uint32_t mode) {
    ++counts.resourceCalls;
    expect(*identifier == expectedMD5.UTF8String && mode == 1, "reader receives only the admitted original MD5 and native mode");
    size_t length = material->bytes[23];
    const unsigned char *data = material->bytes;
    if (length & 128) {
        uintptr_t pointer = 0; std::memcpy(&pointer, data, 8); std::memcpy(&length, data + 8, 8);
        data = reinterpret_cast<const unsigned char *>(pointer);
    }
    expect(length == materialSize, "native material passed directly without truncation");
    for (size_t i = 0; i < length; ++i) assert(data[i] == materialByte(i));
    if (resourceThrows) throw std::runtime_error("owned resource failure");
    Shared pair;
    pair.object = hasObject ? reinterpret_cast<uintptr_t>(&wire) : 0;
    pair.owner = hasOwner ? reinterpret_cast<uintptr_t>(&owner) : 0;
    end(EndAt::AfterResource);
    return pair;
}
size_t fixtureSize(uintptr_t object) { assert(object == reinterpret_cast<uintptr_t>(&wire)); return reportedSize; }
uintptr_t fixtureData(uintptr_t object) {
    assert(object == reinterpret_cast<uintptr_t>(&wire));
    return hasPointer ? reinterpret_cast<uintptr_t>(wire.data()) : 0;
}
void fixtureResourceDestroy(uintptr_t control) {
    assert(control == reinterpret_cast<uintptr_t>(&owner) && owner.shared == -1);
    ++counts.resourceDrops; releases.push_back("resource");
    // The returned copy must outlive destruction of the native buffer.
    std::fill(wire.begin(), wire.end(), 0xa5);
}
void fixtureReleaseWeak(uintptr_t control) {
    assert(control == reinterpret_cast<uintptr_t>(&owner) && counts.resourceDrops == 1);
    ++counts.weakDrops; releases.push_back("weak");
}
NSString *fixtureMD5(NSData *bytes) {
    unsigned char hash[CC_MD5_DIGEST_LENGTH];
#pragma clang diagnostic push
#pragma clang diagnostic ignored "-Wdeprecated-declarations"
    CC_MD5(bytes.bytes, static_cast<CC_LONG>(bytes.length), hash);
#pragma clang diagnostic pop
    NSMutableString *value = [NSMutableString new];
    for (unsigned char byte : hash) [value appendFormat:@"%02x", unsigned(byte)];
    return value;
}
NSData *ownedImage(CFStringRef uti) {
    const unsigned char pixels[] = {255,0,0,255, 0,255,0,255, 0,0,255,255, 255,255,255,255};
    CGColorSpaceRef colors = CGColorSpaceCreateDeviceRGB();
    CGContextRef context = CGBitmapContextCreate(nullptr, 2, 2, 8, 8, colors,
        kCGImageAlphaPremultipliedLast | kCGBitmapByteOrder32Big);
    assert(context); std::memcpy(CGBitmapContextGetData(context), pixels, sizeof(pixels));
    CGImageRef frame = CGBitmapContextCreateImage(context);
    NSMutableData *data = [NSMutableData new];
    CGImageDestinationRef destination = CGImageDestinationCreateWithData((__bridge CFMutableDataRef)data, uti, 1, nullptr);
    assert(destination); CGImageDestinationAddImage(destination, frame, nullptr);
    assert(CGImageDestinationFinalize(destination));
    CFRelease(destination); CGImageRelease(frame); CGContextRelease(context); CGColorSpaceRelease(colors);
    return [data copy];
}
void reset(NSData *bytes, NSData *original = nil) {
    ++cases; counts = {}; releases.clear();
    authorized = current = available = copySucceeds = hasObject = hasOwner = hasPointer = true;
    longMaterial = resourceThrows = false; materialSize = 16;
    converted = false; sourceType = 47;
    endAt = EndAt::Never; endKind = EndKind::Permission; contextBase = runtime.base;
    wire.assign(static_cast<const unsigned char *>(bytes.bytes), static_cast<const unsigned char *>(bytes.bytes) + bytes.length);
    reportedSize = wire.size(); expectedMD5 = fixtureMD5(original ?: bytes);
    ownerTable[2] = reinterpret_cast<uintptr_t>(fixtureResourceDestroy);
    owner = {ownerTable, 0, 0};
}
WEALNativeAttachment original() {
    WEALNativeAttachment result;
    result.origin = WEALNativeAttachmentOrigin::CachedEmoticon270645;
    result.imageBase = runtime.base; result.scope = fixtureScope; result.nativeType = sourceType;
    result.convertedEmoticon = converted;
    result.conversation = @"wxid_owned_peer"; result.sender = result.conversation;
    result.serverID = @"18446744073709551614"; result.publicMD5 = expectedMD5;
    return result;
}
NSDictionary *read(BOOL admitted = YES, NSUInteger limit = 2 * 1024 * 1024, NSDictionary *scopeOverride = nil) {
    WEALNativeAttachment source = original();
    if (scopeOverride) source.scope = scopeOverride;
    __block NSDictionary *answer = nil;
    __block unsigned completions = 0;
    const bool accepted = wealReadNativeEmoticonCache(source, limit, ^BOOL { return authorized; }, ^(NSDictionary *value) {
        ++completions; answer = value;
    });
    expect(accepted == bool(admitted), "submission admission matches scope and readiness");
    expect(completions == unsigned(admitted), "exactly one completion for each admitted job");
    return answer;
}
void clean(unsigned materials, unsigned resources, bool released = true) {
    expect(counts.materials == materials && counts.materialDrops == materials, "native material destroyed exactly once");
    expect(counts.resourceCalls == resources, "native reader called only with usable material and current scope");
    const unsigned drops = resources && hasOwner && !resourceThrows && released ? 1 : 0;
    expect(counts.resourceDrops == drops && counts.weakDrops == drops, "shared buffer and weak owner released exactly once");
    if (drops) expect(releases == std::vector<std::string>{"resource", "weak", "material"}, "buffer lifetime ends before material cleanup");
}
}

@implementation WEALNativeAccountContext
- (uintptr_t)imageBase { return contextBase; }
- (uintptr_t)root { return 0; }
- (uintptr_t)loginContext { return 0; }
- (uintptr_t)serviceRegistry { return 0; }
- (NSDictionary *)scope { return fixtureScope; }
- (BOOL)isCurrent { return current; }
@end

bool wealNativeMessageStoreAvailable(void) { return available; }
bool wealScheduleNativeAccountJob(NSDictionary *scope, WEALNativeAccountJob job, WEALNativeAccountJobCompletion completed) {
    ++counts.scheduled;
    if (!available || !current || ![scope isEqual:fixtureScope]) return false;
    end(EndAt::BeforeJob);
    id result = nil; NSString *failure = nil;
    try { result = job([WEALNativeAccountContext new]); }
    catch (...) { failure = @"owned resource failure"; }
    end(EndAt::BeforeCompletion);
    ++counts.completed;
    completed(current ? result : nil, failure);
    return true;
}
int wealReadOwnCaptureBytes(void *, uint64_t address, void *output, size_t length) {
    // No fallback: neither other process memory nor vendor global addresses can be read.
    ++counts.copies;
    expect(address == reinterpret_cast<uintptr_t>(wire.data()) && length == wire.size(), "only the self-owned resource buffer is copied");
    if (!copySucceeds) return 0;
    std::memcpy(output, wire.data(), length); end(EndAt::DuringCopy); return 1;
}
bool wealPublicEmoticonOriginalValid(const WEALNativeAttachment &) {
    std::fputs("public download must not run in cache fixture\n", stderr); std::abort();
}

int main(int argc, const char *argv[]) { @autoreleasepool {
    assert(argc == 2);
    // Runner passes only the checked-in, self-generated WXGF fixture.
    NSData *wxgf = [NSData dataWithContentsOfFile:[NSString stringWithUTF8String:argv[1]]];
    assert(wxgf.length == 7492);
    fixtureScope = @{@"self_id":@"wxid_owned_self", @"login_session_id":@"owned-login",
        @"desktop_instance":@{@"pid":@47, @"started_us":@1000}};
    runtime = {0x100000000, fixtureMaterial, fixtureMaterialDestroy, fixtureResource,
        fixtureData, fixtureSize, fixtureReleaseWeak};
    prepared.store(true);
#if defined(__arm64__)
    static_assert(std::size(spans) == 15, "expected exact-image evidence inventory");
#endif
    NSData *gif = ownedImage(CFSTR("com.compuserve.gif"));
    NSArray *images = @[gif, ownedImage(CFSTR("public.png")), ownedImage(CFSTR("public.jpeg"))];
    NSArray *mimes = @[@"image/gif", @"image/png", @"image/jpeg"];
    for (NSUInteger i = 0; i < images.count; ++i) {
        reset(images[i]);
        NSDictionary *answer = read();
        expect([answer[@"bytes"] isEqual:images[i]] && [answer[@"mime"] isEqual:mimes[i]], "actual ImageIO validates complete original and MIME");
        expect([answer[@"native_download"] isEqual:@YES] && [answer[@"transport"] isEqual:@"native_emoticon_cache"], "cache transport marked explicitly");
        expect([[NSSet setWithArray:answer.allKeys] isEqual:[NSSet setWithArray:@[@"bytes",@"mime",@"native_download",@"transport"]]], "no material, path or other native fields are exported");
        expect(counts.copies == 1 && counts.scheduled == 1, "one owned account job and one copied original");
        clean(1, 1);
    }
    reset(gif); longMaterial = true; materialSize = 32;
    expect([read()[@"bytes"] isEqual:gif], "32-byte long material is accepted"); clean(1, 1);
    reset(gif); longMaterial = true; materialSize = 16;
    expect([read()[@"bytes"] isEqual:gif], "16-byte long material is accepted"); clean(1, 1);
    for (size_t size : {size_t(0),size_t(15),size_t(17),size_t(22),size_t(24),size_t(31),size_t(33)}) {
        reset(gif); materialSize = size; longMaterial = size > 22;
        expect(!read(), "other resource material lengths fail before native reader"); clean(1, 0);
    }
    reset(gif); authorized = false; expect(!read(NO), "revoked submission has no job"); clean(0, 0);
    reset(gif); available = false; expect(!read(NO), "unprepared account scheduler has no job"); clean(0, 0);
    reset(gif); contextBase++;
    expect(!read(), "another image context cannot use this runtime"); clean(0, 0);
    reset(gif);
    expect(!read(NO, 2048, @{@"self_id":@"wxid_other"}), "different account scope is rejected by scheduler"); clean(0, 0);
    for (EndKind kind : {EndKind::Permission, EndKind::Login}) {
        for (EndAt stage : {EndAt::BeforeJob, EndAt::AfterMaterial, EndAt::AfterResource, EndAt::DuringCopy, EndAt::BeforeCompletion}) {
            reset(gif); endKind = kind; endAt = stage;
            expect(!read(), "ended scope or permission never delivers cache bytes");
            clean(stage == EndAt::BeforeJob ? 0 : 1,
                stage == EndAt::BeforeJob || stage == EndAt::AfterMaterial ? 0 : 1);
        }
    }
    reset(gif); hasObject = false; expect(!read(), "empty object fails"); clean(1, 1);
    reset(gif); hasOwner = false; expect(!read(), "unowned object fails"); clean(1, 1);
    reset(gif); hasPointer = false; expect(!read(), "empty data pointer fails"); clean(1, 1);
    reset(gif); reportedSize = 0; expect(!read(), "empty buffer fails"); clean(1, 1);
    reset(gif); reportedSize = 1024 * 1024 + 17; expect(!read(), "excess native buffer fails before copy"); clean(1, 1);
    reset(gif); copySucceeds = false; expect(!read(), "failed owned read fails"); clean(1, 1);
    reset(gif); resourceThrows = true; expect(!read(), "native resource exception does not leak material"); clean(1, 1);
    reset(gif); expectedMD5 = @"00000000000000000000000000000000";
    expect(!read(), "wrong original digest fails"); clean(1, 1);
    reset([@"owned non-image buffer" dataUsingEncoding:NSUTF8StringEncoding]);
    expect(!read(), "matching digest without valid image data fails"); clean(1, 1);
    reset(gif); expect(!read(YES, gif.length - 1), "requested output byte limit applies"); clean(1, 1);
    for (NSUInteger padding : {NSUInteger(1),NSUInteger(16)}) {
        NSMutableData *padded = [gif mutableCopy];
        std::vector<unsigned char> suffix(padding, static_cast<unsigned char>(padding));
        [padded appendBytes:suffix.data() length:suffix.size()];
        reset(padded, gif);
        expect([read(YES, gif.length)[@"bytes"] isEqual:gif], "canonical suffix trimmed only to the exact original MD5"); clean(1, 1);
        suffix[0] ^= 1;
        padded = [gif mutableCopy]; [padded appendBytes:suffix.data() length:suffix.size()];
        reset(padded, gif); expect(!read(), "noncanonical suffix cannot stand in for the original"); clean(1, 1);
    }
    reset(wxgf);
    expect([read()[@"bytes"] isEqual:wxgf], "ordinary WXGF keeps its exact original digest"); clean(1, 1);
    reset(wxgf); expectedMD5 = @"00000000000000000000000000000000";
    expect(!read(), "ordinary 47 cannot substitute WXGF internal digest for its original MD5"); clean(1, 1);
    reset(wxgf); converted = true; sourceType = 49; expectedMD5 = @"00000000000000000000000000000000";
    NSDictionary *convertedReply = read();
    expect([convertedReply[@"bytes"] isEqual:wxgf] && [convertedReply[@"mime"] isEqual:@"image/x-wxgf"],
        "AppMsg8 converted cache accepts its intact container digest and keeps original cache bytes"); clean(1, 1);
    reset(gif); converted = true; sourceType = 49; expectedMD5 = @"00000000000000000000000000000000";
    expect(!read(), "converted non-WXGF must still match original MD5"); clean(1, 1);
    reset(gif); converted = true; sourceType = 49;
    expect([read()[@"bytes"] isEqual:gif], "converted non-WXGF with matching original MD5 is valid"); clean(1, 1);
    for (NSUInteger offset : {NSUInteger(100), wxgf.length - 24, wxgf.length - 1}) {
        NSMutableData *damaged = [wxgf mutableCopy];
        static_cast<unsigned char *>(damaged.mutableBytes)[offset] ^= 1;
        reset(damaged); converted = true; sourceType = 49; expectedMD5 = @"00000000000000000000000000000000";
        expect(!read(), "converted WXGF rejects changed body, footer marker or internal digest"); clean(1, 1);
    }
    NSMutableData *paddedWxgf = [wxgf mutableCopy];
    const NSUInteger suffixLength = 16 - wxgf.length % 16;
    std::vector<unsigned char> wxgfSuffix(suffixLength, static_cast<unsigned char>(suffixLength));
    [paddedWxgf appendBytes:wxgfSuffix.data() length:wxgfSuffix.size()];
    reset(paddedWxgf); converted = true; sourceType = 49; expectedMD5 = @"00000000000000000000000000000000";
    expect([read()[@"bytes"] isEqual:wxgf], "converted cache padding is removed only to an intact WXGF container"); clean(1, 1);
    reset(wxgf); sourceType = 49;
    expect(!read(NO), "AppMsg49 without converted marker is not admitted"); clean(0, 0);
    reset(wxgf); converted = true;
    expect(!read(NO), "native47 cannot claim the converted marker"); clean(0, 0);
    reset(gif); owner.shared = 1;
    expect([read()[@"bytes"] isEqual:gif], "shared resource remains usable while another owner exists");
    expect(owner.shared == 0, "our shared reference decremented once"); clean(1, 1, false);
    expect(__atomic_fetch_sub(&owner.shared, 1, __ATOMIC_ACQ_REL) == 0, "fixture drops the final separately retained reference");
    fixtureResourceDestroy(reinterpret_cast<uintptr_t>(&owner)); fixtureReleaseWeak(reinterpret_cast<uintptr_t>(&owner));
    expect(counts.resourceDrops == 1 && counts.weakDrops == 1, "remaining native owner can later clean up exactly once");
    std::printf("{\"checks\":%u,\"cases\":%u,\"owned_runtime_only\":true,\"actual_mime_and_md5_validation\":true,\"converted_wxgf_container_digest\":true,\"wechat_executed\":false,\"real_cache_read\":false,\"network_used\":false}\n", checks, cases);
} return 0; }
