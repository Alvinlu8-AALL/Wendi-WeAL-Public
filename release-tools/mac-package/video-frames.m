// Command-line helper for the public Mac app. Only the caller's bounded local MP4 is sampled.
#import <AVFoundation/AVFoundation.h>
#import <AppKit/AppKit.h>
#import <sys/stat.h>
#import <math.h>

static NSDictionary *failure(NSString *reason) {
    return @{@"ok": @NO, @"error": reason};
}

static NSDictionary *sample(NSString *source, NSString *output) {
    struct stat st;
    if (lstat(source.fileSystemRepresentation, &st) || !S_ISREG(st.st_mode) ||
        st.st_size < 16 || st.st_size > 20 * 1024 * 1024) return failure(@"video_invalid");
    NSFileHandle *file = [NSFileHandle fileHandleForReadingAtPath:source];
    NSData *header = [file readDataOfLength:8];
    [file closeFile];
    if (header.length != 8 || memcmp((const char *)header.bytes + 4, "ftyp", 4))
        return failure(@"video_invalid");

    NSURL *url = [NSURL fileURLWithPath:source];
    AVURLAsset *asset = [AVURLAsset URLAssetWithURL:url options:@{
        AVURLAssetReferenceRestrictionsKey: @(AVAssetReferenceRestrictionForbidAll),
        AVURLAssetPreferPreciseDurationAndTimingKey: @YES
    }];
    NSArray<AVAssetTrack *> *videos = [asset tracksWithMediaType:AVMediaTypeVideo];
    if (videos.count != 1 || asset.tracks.count > 8 || asset.hasProtectedContent)
        return failure(@"unsupported_video");
    AVAssetTrack *video = videos.firstObject;
    CGSize size = video.naturalSize;
    if (!isfinite(size.width) || !isfinite(size.height) || size.width <= 0 || size.height <= 0 ||
        size.width > 3840 || size.height > 3840 || size.width * size.height > 8294400)
        return failure(@"video_dimensions");
    double duration = CMTimeGetSeconds(asset.duration);
    if (!isfinite(duration) || duration <= 0) return failure(@"video_duration_unknown");
    if (duration > 60.01) return failure(@"video_too_long");

    AVAssetImageGenerator *generator = [AVAssetImageGenerator assetImageGeneratorWithAsset:asset];
    generator.appliesPreferredTrackTransform = YES;
    generator.maximumSize = CGSizeMake(512, 288);
    generator.requestedTimeToleranceBefore = CMTimeMakeWithSeconds(duration / 12, 60000);
    generator.requestedTimeToleranceAfter = generator.requestedTimeToleranceBefore;
    NSBitmapImageRep *sheet = [[NSBitmapImageRep alloc] initWithBitmapDataPlanes:NULL
        pixelsWide:1536 pixelsHigh:640 bitsPerSample:8 samplesPerPixel:4 hasAlpha:YES
        isPlanar:NO colorSpaceName:NSDeviceRGBColorSpace bytesPerRow:0 bitsPerPixel:0];
    NSGraphicsContext *context = [NSGraphicsContext graphicsContextWithBitmapImageRep:sheet];
    if (!context) return failure(@"video_unavailable");

    NSMutableArray<NSNumber *> *timestamps = [NSMutableArray array];
    [NSGraphicsContext saveGraphicsState];
    [NSGraphicsContext setCurrentContext:context];
    [[NSColor colorWithWhite:0.93 alpha:1] setFill];
    NSRectFill(NSMakeRect(0, 0, 1536, 640));
    NSDictionary *labelStyle = @{NSFontAttributeName:[NSFont systemFontOfSize:18],
                                 NSForegroundColorAttributeName:NSColor.blackColor};
    for (int i = 0; i < 6; ++i) {
        @autoreleasepool {
            CMTime requested = CMTimeMakeWithSeconds(duration * (i + 0.5) / 6, 60000);
            CMTime actual = kCMTimeInvalid;
            CGImageRef image = [generator copyCGImageAtTime:requested actualTime:&actual error:NULL];
            if (!image) continue;
            double at = round(CMTimeGetSeconds(actual) * 1000) / 1000;
            NSUInteger n = timestamps.count;
            if (isfinite(at) && at >= 0 && at <= duration + 0.1 && (!n || at > timestamps.lastObject.doubleValue)) {
                CGFloat x = (n % 3) * 512, y = (1 - n / 3) * 320;
                CGFloat w = CGImageGetWidth(image), h = CGImageGetHeight(image);
                CGContextDrawImage(context.CGContext, CGRectMake(x + (512-w)/2, y + 32 + (288-h)/2, w, h), image);
                NSString *label = [NSString stringWithFormat:@"%lu | %.2f s", (unsigned long)n+1, at];
                [label drawAtPoint:NSMakePoint(x+8, y+6) withAttributes:labelStyle];
                [timestamps addObject:@(at)];
            }
            CGImageRelease(image);
        }
    }
    [NSGraphicsContext restoreGraphicsState];
    if (!timestamps.count) return failure(@"video_no_frames");
    NSData *png = [sheet representationUsingType:NSBitmapImageFileTypePNG properties:@{}];
    if (!png || png.length > 8 * 1024 * 1024) return failure(@"video_image_too_large");
    if (![png writeToFile:output options:NSDataWritingWithoutOverwriting error:NULL])
        return failure(@"video_unavailable");
    return @{@"ok":@YES, @"frames":@(timestamps.count), @"timestamps":timestamps,
             @"duration":@(duration), @"audioRead":@NO,
             @"audioPresent":([asset tracksWithMediaType:AVMediaTypeAudio].count ? @YES : @NO)};
}

int main(int argc, char **argv) {
    @autoreleasepool {
        NSDictionary *result = failure(@"video_invalid");
        @try {
            if (argc == 3) result = sample([NSString stringWithUTF8String:argv[1]],
                                          [NSString stringWithUTF8String:argv[2]]);
        } @catch (NSException *exception) {
            result = failure(@"video_unavailable");
        }
        NSData *json = [NSJSONSerialization dataWithJSONObject:result options:0 error:NULL];
        if (json) fwrite(json.bytes, 1, json.length, stdout);
        return [result[@"ok"] boolValue] ? 0 : 1;
    }
}
