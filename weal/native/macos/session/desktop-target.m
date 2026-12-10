#import <AppKit/AppKit.h>
#import "desktop-target.h"
#import "prepared-target.h"
#import "weal-desktop-instance.h"
#import <CommonCrypto/CommonDigest.h>
#import "../prepared-profile.h"

static NSString *hexadecimal(NSData *data) {
    const unsigned char *bytes = (const unsigned char *)data.bytes;
    NSMutableString *value = [NSMutableString stringWithCapacity:data.length * 2];
    for (NSUInteger i = 0; i < data.length; i++) [value appendFormat:@"%02x", bytes[i]];
    return value;
}

static BOOL approvedMain(NSURL *bundle, NSString *expected) {
    if (![expected isKindOfClass:NSString.class] || expected.length != 64 ||
        [expected rangeOfCharacterFromSet:[[NSCharacterSet characterSetWithCharactersInString:
            @"0123456789abcdef"] invertedSet]].location != NSNotFound) return NO;
    NSURL *main = [bundle URLByAppendingPathComponent:@"Contents/MacOS/WeChat"];
    NSData *bytes = [NSData dataWithContentsOfURL:main options:NSDataReadingMappedIfSafe error:NULL];
    if (!bytes.length || bytes.length > 64 * 1024 * 1024) return NO;
    unsigned char digest[CC_SHA256_DIGEST_LENGTH];
    CC_SHA256(bytes.bytes, (CC_LONG)bytes.length, digest);
    return [hexadecimal([NSData dataWithBytes:digest length:sizeof(digest)]) isEqual:expected];
}

static NSString *preparedRequirement(NSURL *bundle, NSString *expected) {
    if (!approvedMain(bundle, expected)) return nil;
    SecStaticCodeRef code = NULL;
    CFDictionaryRef information = NULL;
    OSStatus status = SecStaticCodeCreateWithPath((__bridge CFURLRef)bundle, kSecCSDefaultFlags, &code);
    if (status == errSecSuccess)
        status = SecStaticCodeCheckValidity(code, kSecCSStrictValidate | kSecCSCheckAllArchitectures, NULL);
    if (status == errSecSuccess)
        status = SecCodeCopySigningInformation(code, kSecCSSigningInformation, &information);
    NSDictionary *details = CFBridgingRelease(information);
    NSData *cdhash = details[(__bridge NSString *)kSecCodeInfoUnique];
    NSString *identifier = details[(__bridge NSString *)kSecCodeInfoIdentifier];
    NSString *requirement = nil;
    if (status == errSecSuccess && [identifier isEqual:@"com.tencent.xinWeChat"] &&
        [cdhash isKindOfClass:NSData.class] && (cdhash.length == 20 || cdhash.length == 32) &&
        approvedMain(bundle, expected))
        requirement = [NSString stringWithFormat:@"identifier \"com.tencent.xinWeChat\" and cdhash H\"%@\"", hexadecimal(cdhash)];
    if (code) CFRelease(code);
    return requirement;
}

@implementation WEALDesktopTarget {
    NSRunningApplication *_application;
    pid_t _pid;
    uint64_t _started;
    NSString *_requirement;
    NSURL *_preparedBundle;
}
+ (instancetype)runningTargetWithError:(NSString **)reason {
    NSArray *apps = [NSRunningApplication runningApplicationsWithBundleIdentifier:@"com.tencent.xinWeChat"];
    if (apps.count != 1) {
        if (reason) *reason = apps.count ? @"ambiguous" : @"not_running";
        return nil;
    }
    WEALDesktopTarget *target = [self new];
    target->_application = apps.firstObject;
    target->_pid = target->_application.processIdentifier;
    target->_started = wealProcessStartMicros(target.pid);
    target->_requirement = (__bridge NSString *)WEAL_WECHAT_REQUIREMENT;
    if (![target isCurrent]) {
        if (reason) *reason = @"unverified";
        return nil;
    }
    return target;
}
+ (NSDictionary *)approvedPreparedClientAtURL:(NSURL *)bundleURL mainSHA256:(NSString *)sha256 {
    if (!bundleURL.isFileURL) return nil;
    NSURL *bundle = bundleURL.URLByResolvingSymlinksInPath.URLByStandardizingPath;
    NSString *requirement = preparedRequirement(bundle, sha256);
    if (!requirement) return nil;
    NSURL *record = [bundle URLByAppendingPathComponent:@"Contents/Resources/weal-prepared-client.json"];
    NSData *bytes = [NSData dataWithContentsOfURL:record];
    if (!bytes || bytes.length > 65536) return nil;
    NSDictionary *manifest = [NSJSONSerialization JSONObjectWithData:bytes options:0 error:NULL];
    if (![manifest isKindOfClass:NSDictionary.class] || ![manifest[@"schema"] isEqual:@1] ||
        ![manifest[@"kind"] isEqual:@"weal-local-development-copy"] ||
        !wealPreparedImageMatches(manifest))
        return nil;
    return @{@"bundle_url":bundle, @"requirement":requirement, @"manifest":manifest};
}
+ (instancetype)preparedTargetWithPID:(pid_t)pid bundleURL:(NSURL *)bundleURL
                  expectedMainSHA256:(NSString *)expectedMainSHA256 error:(NSString **)reason {
    if (reason) *reason = @"prepared_unverified";
    if (pid < 2) return nil;
    NSDictionary *approved = [self approvedPreparedClientAtURL:bundleURL mainSHA256:expectedMainSHA256];
    if (!approved) return nil;
    NSURL *bundle = approved[@"bundle_url"];
    NSRunningApplication *application = [NSRunningApplication runningApplicationWithProcessIdentifier:pid];
    uint64_t started = wealProcessStartMicros(pid);
    if (!started || ![application.bundleURL.URLByResolvingSymlinksInPath.URLByStandardizingPath isEqual:bundle]) return nil;
    WEALDesktopTarget *target = [self new];
    target->_application = application;
    target->_pid = pid;
    target->_started = started;
    target->_requirement = approved[@"requirement"];
    target->_preparedBundle = bundle;
    if (![target isCurrent]) return nil;
    if (reason) *reason = nil;
    return target;
}
- (pid_t)pid { return _pid; }
- (NSDictionary *)instance { return @{@"pid":@(self.pid), @"started_us":@(_started)}; }
- (BOOL)isSameProcess { return _started && wealProcessStartMicros(self.pid) == _started; }
- (BOOL)matchesApplication:(NSRunningApplication *)application { return [_application isEqual:application]; }
- (BOOL)isCurrent {
    return !_application.terminated && _application.processIdentifier == _pid &&
        _requirement && (!_preparedBundle ||
            [_application.bundleURL.URLByResolvingSymlinksInPath.URLByStandardizingPath isEqual:_preparedBundle]) &&
        wealProcessMatchesInstance(_pid, _started, (__bridge CFStringRef)_requirement);
}
@end
