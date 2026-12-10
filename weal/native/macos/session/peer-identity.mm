#import "peer-identity.h"
#import "weal-desktop-instance.h"
#include <sys/socket.h>
#include <sys/un.h>
#include <unistd.h>

namespace {
BOOL textIn(NSString *text, NSString *characters, NSUInteger maximum) {
    return [text isKindOfClass:NSString.class] && text.length && text.length <= maximum &&
        [text rangeOfCharacterFromSet:[[NSCharacterSet characterSetWithCharactersInString:characters]
            invertedSet]].location == NSNotFound;
}
BOOL instance(NSDictionary *value) {
    if (![value isKindOfClass:NSDictionary.class]) return NO;
    id pid = value[@"pid"], start = value[@"started_us"];
    return [pid isKindOfClass:NSNumber.class] && [start isKindOfClass:NSNumber.class] &&
        [pid longLongValue] >= 2 && [pid longLongValue] <= INT32_MAX &&
        [start longLongValue] > 0 && [pid doubleValue] == [pid longLongValue] &&
        [start doubleValue] == [start longLongValue];
}
}

BOOL wealCompanionIdentityValid(NSDictionary *identity) {
    return instance(identity) &&
        textIn(identity[@"identifier"], @"abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789._-", 255) &&
        textIn(identity[@"code_hash"], @"0123456789abcdef", 40) && [identity[@"code_hash"] length] == 40;
}

NSDictionary *wealOwnCompanionIdentity(void) {
    uint64_t started = wealProcessStartMicros(getpid());
    if (!started) return nil;
    SecCodeRef code = NULL;
    CFDictionaryRef information = NULL;
    OSStatus status = SecCodeCopySelf(kSecCSDefaultFlags, &code);
    if (status == errSecSuccess) status = SecCodeCheckValidity(code, kSecCSDefaultFlags, NULL);
    if (status == errSecSuccess) status = SecCodeCopySigningInformation(code, kSecCSSigningInformation, &information);
    NSDictionary *details = CFBridgingRelease(information);
    if (code) CFRelease(code);
    NSData *hash = details[(__bridge NSString *)kSecCodeInfoUnique];
    NSString *identifier = details[(__bridge NSString *)kSecCodeInfoIdentifier];
    if (status != errSecSuccess || ![hash isKindOfClass:NSData.class] || hash.length != 20 || !identifier) return nil;
    NSMutableString *hex = [NSMutableString stringWithCapacity:40];
    const auto *bytes = static_cast<const unsigned char *>(hash.bytes);
    for (NSUInteger i = 0; i < hash.length; i++) [hex appendFormat:@"%02x", bytes[i]];
    NSDictionary *identity = @{@"pid":@(getpid()), @"started_us":@(started), @"identifier":identifier, @"code_hash":hex};
    return wealCompanionIdentityValid(identity) && wealProcessStartMicros(getpid()) == started ? identity : nil;
}

BOOL wealConnectedPeerMatchesIdentity(int socket, NSDictionary *identity) {
    if (!wealCompanionIdentityValid(identity)) return NO;
    pid_t peer = 0;
    socklen_t size = sizeof(peer);
    uid_t user; gid_t group;
    sockaddr_storage address = {};
    socklen_t length = sizeof(address);
    int type = 0; socklen_t typeLength = sizeof(type);
    if (getsockopt(socket, SOL_LOCAL, LOCAL_PEERPID, &peer, &size) || size != sizeof(peer) ||
        peer != [identity[@"pid"] intValue] || getpeereid(socket, &user, &group) || user != geteuid() ||
        getpeername(socket, reinterpret_cast<sockaddr *>(&address), &length) || address.ss_family != AF_UNIX ||
        getsockopt(socket, SOL_SOCKET, SO_TYPE, &type, &typeLength) || type != SOCK_STREAM) return NO;
    NSString *requirement = [NSString stringWithFormat:@"identifier \"%@\" and cdhash H\"%@\"",
        identity[@"identifier"], identity[@"code_hash"]];
    return wealProcessMatchesInstance(peer, [identity[@"started_us"] unsignedLongLongValue], (__bridge CFStringRef)requirement);
}

BOOL wealCaptureInvitationValid(NSDictionary *invitation) {
    if (![invitation isKindOfClass:NSDictionary.class] || ![invitation[@"version"] isEqual:@1] ||
        !wealCompanionIdentityValid(invitation[@"companion"]) || !instance(invitation[@"target_instance"]) ||
        !textIn(invitation[@"bootstrap_key"], @"0123456789abcdef", 64) || [invitation[@"bootstrap_key"] length] != 64)
        return NO;
    NSString *path = invitation[@"socket_path"];
    if (![path isKindOfClass:NSString.class] || !path.isAbsolutePath ||
        ![path isEqual:path.stringByStandardizingPath]) return NO;
    NSData *encoded = [path dataUsingEncoding:NSUTF8StringEncoding allowLossyConversion:NO];
    const auto *bytes = static_cast<const unsigned char *>(encoded.bytes);
    if (!encoded.length || encoded.length >= sizeof(sockaddr_un{}.sun_path)) return NO;
    for (NSUInteger i = 0; i < encoded.length; i++) if (bytes[i] == 0) return NO;
    return YES;
}
