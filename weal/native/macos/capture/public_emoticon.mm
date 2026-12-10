#import "native_emoticon.h"
#import <ImageIO/ImageIO.h>
#import <CommonCrypto/CommonDigest.h>
#include <curl/curl.h>
#include <arpa/inet.h>
#include <charconv>
#include <cstring>
#include <fcntl.h>
#include <memory>
#include <string_view>
#include <sys/socket.h>
#include <unistd.h>
#include <vector>

namespace {
constexpr NSUInteger Maximum = 2 * 1024 * 1024;
template<class T> struct CFObject {
    T value;
    ~CFObject() { if (value) CFRelease(value); }
    operator T() const { return value; }
};
struct Download {
    std::vector<unsigned char> bytes;
    NSUInteger limit = 0, headerBytes = 0;
    uint64_t declared = 0;
    bool hasLength = false, statusOK = false, failed = false;
    BOOL (^keepGoing)(void) = nil;
    bool active() const { return !failed && keepGoing && keepGoing(); }
};
bool asciiEqual(std::string_view left, std::string_view right) {
    if (left.size() != right.size()) return false;
    for (size_t i = 0; i < left.size(); ++i) {
        char c = left[i];
        if (c >= 'A' && c <= 'Z') c += 'a' - 'A';
        if (c != right[i]) return false;
    }
    return true;
}
std::string_view trim(std::string_view value) {
    while (!value.empty() && (value.front() == ' ' || value.front() == '\t')) value.remove_prefix(1);
    while (!value.empty() && (value.back() == ' ' || value.back() == '\t' || value.back() == '\r' || value.back() == '\n')) value.remove_suffix(1);
    return value;
}
size_t headers(char *data, size_t size, size_t count, void *context) {
    auto &state = *static_cast<Download *>(context);
    if (!state.active() || (size && count > SIZE_MAX / size)) return 0;
    size_t length = size * count;
    if (length > 8192 || length > 32768 - state.headerBytes) return 0;
    state.headerBytes += length;
    std::string_view line(data, length);
    if (line.substr(0, 5) == "HTTP/") {
        // No redirect/auth/retry response is accepted. Force HTTP/1.1 below.
        state.statusOK = line.size() >= 13 && (line.substr(0, 9) == "HTTP/1.1 " || line.substr(0, 9) == "HTTP/1.0 ") &&
            line.substr(9, 3) == "200" && (line[12] == ' ' || line[12] == '\r');
        return state.statusOK ? length : 0;
    }
    if (!state.statusOK) return 0;
    if (line == "\r\n") return length;
    size_t colon = line.find(':');
    if (colon == std::string_view::npos || !colon || line.front() == ' ' || line.front() == '\t') return 0;
    auto key = line.substr(0, colon), value = trim(line.substr(colon + 1));
    if (asciiEqual(key, "content-length")) {
        if (state.hasLength || value.empty()) return 0;
        auto parsed = std::from_chars(value.data(), value.data() + value.size(), state.declared);
        if (parsed.ec != std::errc{} || parsed.ptr != value.data() + value.size() ||
            !state.declared || state.declared > state.limit) return 0;
        state.hasLength = true;
    } else if (asciiEqual(key, "content-encoding") && !asciiEqual(value, "identity")) return 0;
    else if (asciiEqual(key, "transfer-encoding") && !asciiEqual(value, "chunked")) return 0;
    return length;
}
size_t append(char *data, size_t size, size_t count, void *context) {
    auto &state = *static_cast<Download *>(context);
    if (!state.active() || !state.statusOK || (size && count > SIZE_MAX / size)) return 0;
    size_t length = size * count;
    if (length > state.limit - state.bytes.size()) return 0;
    try { state.bytes.insert(state.bytes.end(), data, data + length); }
    catch (...) { state.failed = true; return 0; }
    return length;
}
int progress(void *context, curl_off_t total, curl_off_t current, curl_off_t, curl_off_t) {
    auto &state = *static_cast<Download *>(context);
    return !state.active() || total < 0 || current < 0 ||
        static_cast<uint64_t>(total) > state.limit || static_cast<uint64_t>(current) > state.limit;
}
bool publicIPv4(const unsigned char *p) {
    // Reject non-public, shared, local, documentation, benchmark and multicast
    // destinations after DNS resolution, not just literal host names.
    return p[0] != 0 && p[0] != 10 && p[0] != 127 && p[0] < 224 &&
        !(p[0] == 100 && p[1] >= 64 && p[1] <= 127) &&
        !(p[0] == 169 && p[1] == 254) && !(p[0] == 172 && p[1] >= 16 && p[1] <= 31) &&
        !(p[0] == 192 && (p[1] == 168 || (p[1] == 0 && (p[2] == 0 || p[2] == 2)) ||
                         (p[1] == 88 && p[2] == 99))) &&
        !(p[0] == 198 && (p[1] == 18 || p[1] == 19 || (p[1] == 51 && p[2] == 100))) &&
        !(p[0] == 203 && p[1] == 0 && p[2] == 113);
}
bool publicIPv6(const unsigned char *p) {
    // Accept global unicast only. Reject protocol/translation/tunnel and
    // documentation prefixes instead of depending on local routing policy.
    return (p[0] & 0xe0) == 0x20 &&
        !(p[0] == 0x20 && p[1] == 0x01 && (p[2] < 2 || (p[2] == 0x0d && p[3] == 0xb8))) &&
        !(p[0] == 0x20 && p[1] == 0x02) &&
        !(p[0] == 0x3f && p[1] == 0xff && (p[2] & 0xf0) == 0);
}
curl_socket_t openSocket(void *context, curlsocktype purpose, curl_sockaddr *address) {
    auto &state = *static_cast<Download *>(context);
    if (!state.active() || purpose != CURLSOCKTYPE_IPCXN || !address || address->socktype != SOCK_STREAM) return CURL_SOCKET_BAD;
    bool allowed = false;
    if (address->family == AF_INET && address->addrlen >= sizeof(sockaddr_in)) {
        const auto *ip = reinterpret_cast<const sockaddr_in *>(&address->addr);
        allowed = publicIPv4(reinterpret_cast<const unsigned char *>(&ip->sin_addr));
    } else if (address->family == AF_INET6 && address->addrlen >= sizeof(sockaddr_in6)) {
        const auto *ip = reinterpret_cast<const sockaddr_in6 *>(&address->addr);
        allowed = ip->sin6_scope_id == 0 && publicIPv6(ip->sin6_addr.s6_addr);
    }
    if (!allowed) return CURL_SOCKET_BAD;
    int fd = socket(address->family, address->socktype, address->protocol);
    if (fd >= 0 && fcntl(fd, F_SETFD, FD_CLOEXEC)) { close(fd); fd = -1; }
    return fd;
}
bool transportReady() {
    static dispatch_once_t once;
    static bool ready = false;
    dispatch_once(&once, ^{
        // Never cleanup process-global curl state while another task/client
        // may still use it. This is not run by the startup image callback.
        if (curl_global_init(CURL_GLOBAL_DEFAULT) != CURLE_OK) return;
        const curl_version_info_data *info = curl_version_info(CURLVERSION_NOW);
        ready = info && (info->features & CURL_VERSION_ASYNCHDNS) && (info->features & CURL_VERSION_SSL) &&
            (info->features & CURL_VERSION_THREADSAFE) && info->version_num >= 0x075500;
    });
    return ready;
}
NSString *validatedMime(NSData *bytes, BOOL verifiedOriginalDigest, BOOL (^keepGoing)(void)) {
    const auto *raw = static_cast<const unsigned char *>(bytes.bytes);
    if (bytes.length >= 42 && bytes.length <= 1024 * 1024 && !std::memcmp(raw, "wxgf", 4)) {
        // Only forward the original bytes. The standalone decoder checks the container.
        return verifiedOriginalDigest && keepGoing() ? @"image/x-wxgf" : nil;
    }
    NSString *mime = nil, *uti = nil;
    if (bytes.length >= 14 && (!std::memcmp(raw, "GIF87a", 6) || !std::memcmp(raw, "GIF89a", 6))) {
        mime = @"image/gif"; uti = @"com.compuserve.gif";
    } else if (bytes.length >= 8 && !std::memcmp(raw, "\x89PNG\r\n\x1a\n", 8)) {
        mime = @"image/png"; uti = @"public.png";
    } else if (bytes.length >= 3 && raw[0] == 0xff && raw[1] == 0xd8 && raw[2] == 0xff) {
        mime = @"image/jpeg"; uti = @"public.jpeg";
    } else return nil;
    NSDictionary *options = @{(__bridge NSString *)kCGImageSourceShouldCache:@NO};
    CFObject<CGImageSourceRef> source{CGImageSourceCreateWithData((__bridge CFDataRef)bytes, (__bridge CFDictionaryRef)options)};
    if (!source) return nil;
    size_t count = CGImageSourceGetCount(source);
    bool valid = count >= 1 && count <= 300 && CGImageSourceGetStatus(source) == kCGImageStatusComplete &&
        [uti isEqual:(__bridge NSString *)CGImageSourceGetType(source)];
    uint64_t total = 0;
    for (size_t i = 0; valid && i < count; i++) {
        if (!keepGoing()) { valid = false; break; }
        NSDictionary *properties = CFBridgingRelease(CGImageSourceCopyPropertiesAtIndex(source, i, nullptr));
        NSNumber *w = properties[(__bridge NSString *)kCGImagePropertyPixelWidth];
        NSNumber *h = properties[(__bridge NSString *)kCGImagePropertyPixelHeight];
        if (![w isKindOfClass:NSNumber.class] || ![h isKindOfClass:NSNumber.class]) { valid = false; break; }
        uint64_t width = w.unsignedLongLongValue, height = h.unsignedLongLongValue;
        if (!width || !height || width > 4194304 || height > 4194304 || width * height > 4194304 ||
            width * height > 150000000 - total) { valid = false; break; }
        total += width * height;
        CFObject<CGImageRef> frame{CGImageSourceCreateImageAtIndex(source, i, (__bridge CFDictionaryRef)options)};
        if (!frame) { valid = false; break; }
        valid = CGImageGetWidth(frame) == width && CGImageGetHeight(frame) == height;
        if (valid) {
            std::vector<unsigned char> pixels(static_cast<size_t>(width * height * 4));
            CFObject<CGColorSpaceRef> colors{CGColorSpaceCreateDeviceRGB()};
            CFObject<CGContextRef> context{colors ? CGBitmapContextCreate(pixels.data(), width, height, 8, width * 4,
                colors, kCGImageAlphaPremultipliedLast | kCGBitmapByteOrder32Big) : nullptr};
            if (context) {
                CGContextDrawImage(context, CGRectMake(0, 0, width, height), frame);
            }
            valid = context && CGImageSourceGetStatusAtIndex(source, i) == kCGImageStatusComplete;
        }
    }
    return valid && keepGoing() ? mime : nil;
}
}

bool wealPublicEmoticonRuntimeAvailable(void) { return transportReady(); }

NSDictionary *wealValidateEmoticonBytes(NSData *input, NSString *md5, NSUInteger limit,
    BOOL cachePadding, BOOL (^keepGoing)(void), BOOL convertedCache) {
    if (!input.length || input.length > limit + (cachePadding ? 16 : 0) || !keepGoing || !keepGoing()) return nil;
    NSData *bytes = input;
    BOOL convertedWxgf = convertedCache && input.length >= 42 && !std::memcmp(input.bytes, "wxgf", 4);
    auto matches = [&](NSData *candidate) -> bool {
        unsigned char hash[CC_MD5_DIGEST_LENGTH];
#pragma clang diagnostic push
#pragma clang diagnostic ignored "-Wdeprecated-declarations"
        CC_MD5(candidate.bytes, static_cast<CC_LONG>(candidate.length), hash);
#pragma clang diagnostic pop
        NSMutableString *value = [NSMutableString new];
        for (unsigned char byte : hash) [value appendFormat:@"%02x", unsigned(byte)];
        return [value isEqual:md5];
    };
    auto validContainerDigest = [](NSData *candidate) -> bool {
        static const unsigned char footer[] = {0x92,0xe5,0xbd,0xbd,0,0,0,0};
        if (candidate.length < 42 || candidate.length > 1024 * 1024) return false;
        const auto *raw = static_cast<const uint8_t *>(candidate.bytes);
        size_t end = candidate.length - 24;
        if (std::memcmp(raw + end, footer, 8)) return false;
        unsigned char hash[CC_MD5_DIGEST_LENGTH];
#pragma clang diagnostic push
#pragma clang diagnostic ignored "-Wdeprecated-declarations"
        CC_MD5(raw, static_cast<CC_LONG>(end), hash);
#pragma clang diagnostic pop
        return std::memcmp(hash, raw + end + 8, 16) == 0;
    };
    bool accepted = convertedWxgf ? validContainerDigest(bytes) : !md5.length || matches(bytes);
    if (!accepted) {
        if (!cachePadding) return nil;
        const auto *raw = static_cast<const uint8_t *>(bytes.bytes);
        NSUInteger count = raw[bytes.length - 1];
        if (!count || count > 16 || count >= bytes.length) return nil;
        for (NSUInteger i = bytes.length - count; i < bytes.length; i++) if (raw[i] != count) return nil;
        bytes = [bytes subdataWithRange:NSMakeRange(0, bytes.length - count)];
        if (!(convertedWxgf ? validContainerDigest(bytes) : matches(bytes))) return nil;
    }
    if (bytes.length > limit) return nil;
    NSString *mime = validatedMime(bytes, md5.length > 0, keepGoing);
    return mime && keepGoing() ? @{@"bytes":bytes, @"mime":mime, @"native_download":@(cachePadding),
        @"transport":cachePadding ? @"native_emoticon_cache" : @"public_https"} : nil;
}

NSDictionary *wealReadPublicEmoticon(const WEALNativeAttachment &original, NSUInteger limit, BOOL (^keepGoing)(void)) {
    if (NSThread.isMainThread || !limit || limit > Maximum || !keepGoing || !keepGoing() ||
        !wealPublicEmoticonOriginalValid(original) || !transportReady()) return nil;
    std::unique_ptr<CURL, decltype(&curl_easy_cleanup)> curl(curl_easy_init(), curl_easy_cleanup);
    if (!curl) return nil;
    Download state; state.limit = limit; state.keepGoing = [keepGoing copy];
    state.bytes.reserve(limit);
    auto set = [&](CURLoption option, auto value) { return curl_easy_setopt(curl.get(), option, value) == CURLE_OK; };
    if (!set(CURLOPT_URL, original.publicURL.UTF8String) || !set(CURLOPT_PROTOCOLS_STR, "http,https") ||
        !set(CURLOPT_FOLLOWLOCATION, 0L) || !set(CURLOPT_MAXREDIRS, 0L) ||
        !set(CURLOPT_PROXY, "") || !set(CURLOPT_NOPROXY, "*") || !set(CURLOPT_NETRC, static_cast<long>(CURL_NETRC_IGNORED)) ||
        !set(CURLOPT_HTTPAUTH, static_cast<long>(CURLAUTH_NONE)) || !set(CURLOPT_UNRESTRICTED_AUTH, 0L) ||
        !set(CURLOPT_SSL_VERIFYPEER, 1L) || !set(CURLOPT_SSL_VERIFYHOST, 2L) ||
        !set(CURLOPT_HTTP_VERSION, static_cast<long>(CURL_HTTP_VERSION_1_1)) ||
        !set(CURLOPT_ACCEPT_ENCODING, "identity") || !set(CURLOPT_HTTP_CONTENT_DECODING, 0L) ||
        !set(CURLOPT_USERAGENT, "Wendi/0.8") || !set(CURLOPT_NOSIGNAL, 1L) ||
        !set(CURLOPT_CONNECTTIMEOUT_MS, 3000L) || !set(CURLOPT_TIMEOUT_MS, 8000L) ||
        !set(CURLOPT_MAXFILESIZE_LARGE, static_cast<curl_off_t>(limit)) ||
        !set(CURLOPT_FRESH_CONNECT, 1L) || !set(CURLOPT_FORBID_REUSE, 1L) ||
        !set(CURLOPT_OPENSOCKETFUNCTION, openSocket) || !set(CURLOPT_OPENSOCKETDATA, &state) ||
        !set(CURLOPT_HEADERFUNCTION, headers) || !set(CURLOPT_HEADERDATA, &state) ||
        !set(CURLOPT_WRITEFUNCTION, append) || !set(CURLOPT_WRITEDATA, &state) ||
        !set(CURLOPT_XFERINFOFUNCTION, progress) || !set(CURLOPT_XFERINFODATA, &state) || !set(CURLOPT_NOPROGRESS, 0L)) return nil;
    if (curl_easy_perform(curl.get()) != CURLE_OK || !state.active() || state.bytes.empty() ||
        (state.hasLength && state.declared != state.bytes.size())) return nil;
    long status = 0;
    if (curl_easy_getinfo(curl.get(), CURLINFO_RESPONSE_CODE, &status) != CURLE_OK || status != 200) return nil;
    NSData *bytes = [NSData dataWithBytes:state.bytes.data() length:state.bytes.size()];
    NSDictionary *validated = wealValidateEmoticonBytes(bytes, original.publicMD5, limit, NO, keepGoing);
    NSString *mime = validated[@"mime"];
    // Preserve all original frames/bytes; the dashboard's existing isolated
    // emoticon worker chooses its bounded model contact sheet later.
    return mime ? @{@"bytes":bytes, @"mime":mime, @"native_download":@NO,
        @"transport":[original.publicURL hasPrefix:@"https://"] ? @"public_https" : @"public_http_md5"} : nil;
}
