#import "provider.h"
#import "prepared-launch.h"
#include "../identifiers.h"
#include <cstdlib>
#include <cstring>
#include <unistd.h>

@interface WEALPreparedPersonalSource : NSObject <WEALPersonalSource>
- (instancetype)initWithConfiguration:(NSDictionary *)configuration error:(NSString **)reason;
@property(nonatomic, readonly) WEALDesktopTarget *target;
@end

@implementation WEALPreparedPersonalSource {
    WEALPreparedLaunch *_launch;
    id<WEALPersonalSource> _source;
    NSArray<NSString *> *_chats;
    NSURL *_directory;
}
- (instancetype)initWithConfiguration:(NSDictionary *)configuration error:(NSString **)reason {
    if (!(self = [super init])) return nil;
    if (reason) *reason = @"invalid_launch_configuration";
    if (!NSThread.isMainThread || ![configuration isKindOfClass:NSDictionary.class] ||
        ![configuration[@"version"] isEqual:@1]) return nil;
    NSString *bundle = configuration[@"bundle"], *hash = configuration[@"main_sha256"];
    NSArray *chats = configuration[@"conversations"];
    if (![bundle isKindOfClass:NSString.class] || !bundle.isAbsolutePath || bundle.length > 4096 ||
        ![bundle.pathExtension isEqual:@"app"] || ![hash isKindOfClass:NSString.class] || hash.length != 64 ||
        ![chats isKindOfClass:NSArray.class] || chats.count > 512) return nil;
    for (id chat in chats) {
        auto identifier = weal::identifierBytes(chat);
        if (!weal::person(identifier) && !weal::room(identifier)) return nil;
    }
    _chats = [[NSOrderedSet orderedSetWithArray:chats] array];
    // A short private path also fits sockaddr_un on macOS. mkdtemp creates
    // mode 0700 atomically; capture-listener verifies ownership and permissions.
    NSString *templatePath = [NSTemporaryDirectory() stringByAppendingPathComponent:@"wln.XXXXXX"];
    char *storage = strdup(templatePath.fileSystemRepresentation);
    if (!storage) return nil;
    char *created = mkdtemp(storage);
    if (created) _directory = [NSURL fileURLWithPath:@(created) isDirectory:YES];
    free(storage);
    if (!_directory) return nil;
    NSString *recovery = configuration[@"recovery_directory"];
    if (recovery && (![recovery isKindOfClass:NSString.class] || !recovery.isAbsolutePath ||
        recovery.length > 4096 || !configuration[@"recover_instance"])) return nil;
    _launch = [[WEALPreparedLaunch alloc] initWithApprovedBundle:[NSURL fileURLWithPath:bundle isDirectory:YES]
        mainSHA256:hash onlyInstance:configuration[@"recover_instance"]
        recoveryDirectory:recovery ? [NSURL fileURLWithPath:recovery isDirectory:YES] : nil error:reason];
    if (!_launch) return nil;
    _source = [_launch openSourceForConversations:_chats directory:_directory error:reason];
    if (!_source) return nil;
    return self;
}
- (WEALDesktopTarget *)target { return _launch.target; }
- (NSString *)recoveryDirectory { return _launch.recoveryDirectory.path; }
- (BOOL)resetConnection {
    if (!NSThread.isMainThread || !_launch || ![self.target isCurrent]) return NO;
    [_source close]; _source = nil;
    _source = [_launch openSourceForConversations:_chats directory:_directory error:nullptr];
    return _source != nil;
}
- (NSDictionary *)status { return [_source status]; }
- (NSDictionary *)loginInfo { return [_source loginInfo]; }
- (void)readContactPage:(NSDictionary *)request completion:(void (^)(NSDictionary *))completion {
    if ([_source respondsToSelector:@selector(readContactPage:completion:)]) [_source readContactPage:request completion:completion];
    else completion([_source respondsToSelector:@selector(contactPage:)] ? [_source contactPage:request] : nil);
}
- (NSDictionary *)contactPage:(NSDictionary *)request {
    return [_source respondsToSelector:@selector(contactPage:)] ? [_source contactPage:request] : nil;
}
- (BOOL)selectConversations:(NSArray *)chats scope:(NSDictionary *)scope {
    if (![_source respondsToSelector:@selector(selectConversations:scope:)] || ![_source selectConversations:chats scope:scope]) return NO;
    _chats = [[NSArray alloc] initWithArray:chats copyItems:YES];
    return YES;
}
- (BOOL)subscribe:(NSDictionary *)scope permissions:(NSDictionary *)permissions events:(id<WEALPersonalEvents>)events {
    return [_source subscribe:scope permissions:permissions events:events];
}
- (NSDictionary *)sendText:(NSDictionary *)request { return [_source sendText:request]; }
- (NSDictionary *)sendQuote:(NSDictionary *)request { return [_source sendQuote:request]; }
- (NSDictionary *)receipt:(NSDictionary *)request { return [_source receipt:request]; }
- (NSData *)attachment:(NSDictionary *)request { return [_source attachment:request]; }
- (void)historyText:(NSDictionary *)request completion:(void (^)(NSDictionary *))completion {
    if ([_source respondsToSelector:@selector(historyText:completion:)]) [_source historyText:request completion:completion];
    else completion(nil);
}
- (void)historyIntervalPage:(NSDictionary *)request completion:(void (^)(NSDictionary *))completion {
    if ([_source respondsToSelector:@selector(historyIntervalPage:completion:)]) [_source historyIntervalPage:request completion:completion];
    else completion(nil);
}
- (void)cancelHistoryInterval {
    if ([_source respondsToSelector:@selector(cancelHistoryInterval)]) [_source cancelHistoryInterval];
}
- (void)mediaForIncomingMessage:(NSDictionary *)request completion:(void (^)(NSDictionary *))completion {
    if (!completion) return;
    if ([_source respondsToSelector:@selector(mediaForIncomingMessage:completion:)])
        [_source mediaForIncomingMessage:request completion:completion];
    else completion(nil);
}
- (void)close {
    [_source close]; _source = nil;
    [_launch close]; _launch = nil;
    // Listener removes its socket; rmdir never recursively removes other files.
    if (_directory) { rmdir(_directory.path.fileSystemRepresentation); _directory = nil; }
}
- (void)dealloc { [self close]; }
@end

id<WEALPersonalSource> WEALOpenPersonalSource(WEALDesktopTarget *target) {
    // Running Tencent-signed applications are not the separately approved
    // prepared copy. Discovery must never turn into a load/patch operation.
    (void)target;
    return nil;
}

id<WEALPersonalSource> WEALOpenApprovedPersonalSource(NSDictionary *configuration,
    WEALDesktopTarget **target, NSString **reason) {
    if (target) *target = nil;
    WEALPreparedPersonalSource *source = [[WEALPreparedPersonalSource alloc] initWithConfiguration:configuration error:reason];
    if (source && target) *target = source.target;
    return source;
}
