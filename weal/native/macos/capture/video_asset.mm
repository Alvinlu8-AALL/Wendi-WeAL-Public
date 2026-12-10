#import "video_asset.h"
#import <AVFoundation/AVFoundation.h>
#import <CoreVideo/CoreVideo.h>
#include <cerrno>
#include <cmath>
#include <cstdint>
#include <cstdlib>
#include <cstring>
#include <fcntl.h>
#include <initializer_list>
#include <string>
#include <sys/stat.h>
#include <unistd.h>

namespace {
uint32_t be32(const uint8_t *p) {
    return uint32_t(p[0]) << 24 | uint32_t(p[1]) << 16 | uint32_t(p[2]) << 8 | p[3];
}
bool boxType(const uint8_t *p, const char *type) { return std::memcmp(p, type, 4) == 0; }
bool mp4Container(NSData *data) {
    const auto *bytes = static_cast<const uint8_t *>(data.bytes);
    size_t offset = 0, boxes = 0;
    bool fileType = false, movie = false, media = false;
    while (offset < data.length) {
        if (++boxes > 4096 || data.length - offset < 8) return false;
        const auto *p = bytes + offset;
        uint64_t size = be32(p), header = 8;
        if (size == 1) {
            if (data.length - offset < 16) return false;
            size = uint64_t(be32(p + 8)) << 32 | be32(p + 12); header = 16;
        } else if (!size) size = data.length - offset;
        if (size < header || size > data.length - offset) return false;
        if (boxType(p + 4, "ftyp")) {
            if (offset || fileType || size < header + 8 || (size - header - 8) % 4) return false;
            const auto *major = p + header;
            bool supported = false;
            for (const char *brand : {"isom", "iso2", "iso4", "iso5", "iso6", "mp41", "mp42", "avc1", "hvc1", "hev1"})
                if (boxType(major, brand)) supported = true;
            if (!supported) return false;
            fileType = true;
        } else if (boxType(p + 4, "moov")) {
            if (movie || size == header) return false;
            movie = true;
        } else if (boxType(p + 4, "mdat")) {
            if (size > header) media = true;
        } else if (boxType(p + 4, "moof") || boxType(p + 4, "styp")) return false;
        offset += static_cast<size_t>(size);
    }
    return fileType && movie && media;
}

struct PrivateInput {
    std::string directory;
    int directoryFD = -1, fileFD = -1;
    ~PrivateInput() {
        if (fileFD >= 0) close(fileFD);
        if (directoryFD >= 0) { unlinkat(directoryFD, "video.mp4", 0); close(directoryFD); }
        if (!directory.empty()) rmdir(directory.c_str());
    }
    bool write(NSData *bytes, BOOL (^keepGoing)(void)) {
        std::string pattern = std::string(NSTemporaryDirectory().fileSystemRepresentation) + "weal-video-XXXXXX";
        if (!mkdtemp(pattern.data())) return false;
        directory = pattern;
        directoryFD = open(pattern.c_str(), O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC);
        struct stat st{};
        if (directoryFD < 0 || fstat(directoryFD, &st) || !S_ISDIR(st.st_mode) ||
            st.st_uid != getuid() || (st.st_mode & 0777) != 0700) return false;
        fileFD = openat(directoryFD, "video.mp4", O_WRONLY | O_CREAT | O_EXCL | O_NOFOLLOW | O_CLOEXEC, 0600);
        if (fileFD < 0) return false;
        size_t offset = 0;
        while (offset < bytes.length) {
            if (!keepGoing()) return false;
            ssize_t n = ::write(fileFD, static_cast<const uint8_t *>(bytes.bytes) + offset,
                                MIN(NSUInteger{65536}, bytes.length - offset));
            if (n < 0 && errno == EINTR) continue;
            if (n <= 0) return false;
            offset += static_cast<size_t>(n);
        }
        return true;
    }
};
bool validDimensions(CGSize size) {
    return std::isfinite(size.width) && std::isfinite(size.height) && size.width > 0 && size.height > 0 &&
        size.width <= 3840 && size.height <= 3840 && size.width * size.height <= 8294400;
}

bool readTrack(AVAsset *asset, AVAssetTrack *track, bool video, BOOL (^keepGoing)(void)) {
    AVAssetReader *reader = [[AVAssetReader alloc] initWithAsset:asset error:nullptr];
    NSDictionary *settings = video ? @{(__bridge NSString *)kCVPixelBufferPixelFormatTypeKey:@(kCVPixelFormatType_32BGRA)} : nil;
    AVAssetReaderTrackOutput *output = [[AVAssetReaderTrackOutput alloc] initWithTrack:track outputSettings:settings];
    output.alwaysCopiesSampleData = NO;
    if (!reader || ![reader canAddOutput:output] || !keepGoing()) return false;
    [reader addOutput:output];
    if (![reader startReading]) return false;
    NSUInteger samples = 0;
    @try {
        while (keepGoing()) {
            @autoreleasepool {
                CMSampleBufferRef sample = [output copyNextSampleBuffer];
                if (!sample) return samples && reader.status == AVAssetReaderStatusCompleted && keepGoing();
                bool valid = CMSampleBufferDataIsReady(sample) && CMSampleBufferGetNumSamples(sample) > 0;
                if (video) {
                    CVImageBufferRef pixels = CMSampleBufferGetImageBuffer(sample);
                    valid = valid && pixels && validDimensions(CGSizeMake(
                        CVPixelBufferGetWidth(pixels), CVPixelBufferGetHeight(pixels)));
                } else {
                    valid = valid && CMSampleBufferGetTotalSampleSize(sample) > 0;
                }
                CFRelease(sample);
                if (!valid || ++samples > (video ? 7200 : 20000)) return false;
            }
        }
        return false;
    } @finally {
        [reader cancelReading];
    }
}
}

NSData *wealValidatedVideo(NSData *bytes, NSUInteger limit, BOOL (^keepGoing)(void)) {
    if (NSThread.isMainThread || ![bytes isKindOfClass:NSData.class] || bytes.length < 24 ||
        !limit || limit > 16 * 1024 * 1024 || bytes.length > limit || !keepGoing || !keepGoing()) return nil;
    bytes = [bytes copy];
    if (!mp4Container(bytes)) return nil;
    PrivateInput input;
    if (!input.write(bytes, keepGoing)) return nil;
    NSURL *url = [NSURL fileURLWithPath:@((input.directory + "/video.mp4").c_str())];
    AVURLAsset *asset = [AVURLAsset URLAssetWithURL:url options:@{
        AVURLAssetReferenceRestrictionsKey:@(AVAssetReferenceRestrictionForbidAll),
        AVURLAssetPreferPreciseDurationAndTimingKey:@YES}];
    // Synchronous local inspection stays on the bounded worker queue. No
    // external reference is followed and no account data is inspected here.
    if (!keepGoing() || asset.hasProtectedContent || asset.canContainFragments) return nil;
    double duration = CMTimeGetSeconds(asset.duration);
    if (!std::isfinite(duration) || duration <= 0 || duration > 60.01) return nil;
    NSArray<AVAssetTrack *> *tracks = asset.tracks;
    if (!tracks.count || tracks.count > 3) return nil;
    NSUInteger videos = 0, audios = 0;
    for (AVAssetTrack *track in tracks) {
        if ([track.mediaType isEqual:AVMediaTypeVideo]) {
            if (++videos > 1 || !validDimensions(track.naturalSize)) return nil;
        } else if ([track.mediaType isEqual:AVMediaTypeAudio]) {
            if (++audios > 2) return nil;
        } else return nil;
    }
    if (videos != 1) return nil;
    for (AVAssetTrack *track in tracks)
        if (!readTrack(asset, track, [track.mediaType isEqual:AVMediaTypeVideo], keepGoing)) return nil;
    // This is byte-preserving MP4 validation, not a guarantee of every player
    // codec, audio decode, or full Windows parity. Unknown inputs fail closed.
    return keepGoing() ? bytes : nil;
}
