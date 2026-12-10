// Owned fixture for WeAL's inline-media delivery. No private client objects,
// client libraries, account access, sockets or network downloads are linked.
#import <Foundation/Foundation.h>
#import "../weal/native/macos/capture/media_transfer.h"
#import "../weal/native/macos/capture/native_voice.h"
#import "../weal/native/macos/capture/native_emoticon.h"
#import "../weal/native/macos/capture/native_emoticon_cache.h"
#import "../weal/native/macos/capture/video_asset.h"
#include <cstdlib>

constexpr uintptr_t FixtureBase = 0x100000000;
static unsigned checks = 0;
static void require(bool value, const char *message) {
    if (!value) { fprintf(stderr, "inline voice fixture: %s\n", message); std::exit(1); }
    ++checks;
}
static void unexpected(const char *operation) {
    fprintf(stderr, "inline voice must not call %s\n", operation); std::abort();
}
uintptr_t wealNetworkInlineVoiceBase(void) { return FixtureBase; }
NSString *wealDownloadNativeAttachment(const WEALNativeAttachment &, NSUInteger,
    BOOL (^)(void), void (^)(NSData *)) { unexpected("native download"); return nil; }
void wealCancelNativeAttachment(NSString *) { unexpected("native cancellation"); }
bool wealPublicEmoticonOriginalValid(const WEALNativeAttachment &) { unexpected("public emoticon validation"); return false; }
NSDictionary *wealReadPublicEmoticon(const WEALNativeAttachment &, NSUInteger,
    BOOL (^)(void)) { unexpected("public download"); return nil; }
bool wealCachedEmoticonOriginalValid(const WEALNativeAttachment &) { unexpected("native emoticon cache validation"); return false; }
bool wealReadNativeEmoticonCache(const WEALNativeAttachment &, NSUInteger, BOOL (^)(void), void (^)(NSDictionary *)) {
    unexpected("native emoticon cache read"); return false;
}
NSData *wealValidatedVideo(NSData *, NSUInteger, BOOL (^)(void)) { unexpected("video conversion"); return nil; }

int main(void) { @autoreleasepool {
    NSData *json = [NSFileHandle.fileHandleWithStandardInput readDataToEndOfFile];
    NSDictionary *input = [NSJSONSerialization JSONObjectWithData:json options:0 error:nil];
    require([input isKindOfClass:NSDictionary.class], "fixture JSON");
    NSData *audio = [[NSData alloc] initWithBase64EncodedString:input[@"data"] options:0];
    require(audio.length && [wealVoiceContainer(audio) isEqual:input[@"mime"]], "real encoded container");
    NSDictionary *scope = @{@"self_id":@"wxid_fixture_self", @"login_session_id":@"owned-voice-login",
        @"desktop_instance":@"owned-voice-desktop"};
    NSString *sender = @"wxid_fixture_peer";
    NSString *chat = [input[@"group"] boolValue] ? @"fixture@chatroom" : sender;
    NSMutableDictionary *header = [scope mutableCopy];
    [header addEntriesFromDictionary:@{@"native_type":@34, @"message_id":@"18446744073709551614",
        @"time":@1700000000, @"from_wxid":chat, @"to_wxid":scope[@"self_id"], @"sender_wxid":sender,
        @"weal_native_voice":@{@"size":@(audio.length), @"mime":input[@"mime"], @"duration_ms":input[@"duration_ms"]}}];
    WEALNativeAttachment original;
    require(wealNativeVoiceAttachment(header, audio, scope, FixtureBase, original), "owned original adapter");
    require(original.origin == WEALNativeAttachmentOrigin::InlineVoice, "inline origin");
    __block BOOL allowed = YES;
    WEALCaptureMedia *media = [[WEALCaptureMedia alloc] initWithScope:scope kinds:@[@"voice"] authorize:^BOOL { return allowed; }];
    require([media remember:original header:header], "remember original");
    NSDictionary *request = @{@"self_id":scope[@"self_id"], @"conversation_id":chat, @"sender_wxid":sender,
        @"server_id":header[@"message_id"], @"kind":@"voice", @"max_bytes":@(262144)};
    NSDictionary *begin = [media command:@"media_begin" arguments:request];
    NSString *token = begin[@"transfer_id"];
    require(token.length && [begin[@"state"] isEqual:@"pending"], "begin transfer");
    NSDictionary *poll = [media command:@"media_poll" arguments:@{@"transfer_id":token}];
    require([poll[@"state"] isEqual:@"ready"] && [poll[@"scope"] isEqual:scope], "poll ready under original scope");
    require(wealMediaDescriptorMatches(poll[@"asset"], poll[@"header"], request, scope), "actual descriptor match");
    require([poll[@"asset"][@"mime"] isEqual:input[@"mime"]] &&
        [poll[@"asset"][@"size"] unsignedIntegerValue] == audio.length, "original MIME and size");
    require(poll[@"header"][@"weal_native_voice"] == nil, "private metadata omitted");
    NSMutableArray *chunks = [NSMutableArray new];
    NSMutableData *joined = [NSMutableData new];
    while (joined.length < audio.length) {
        NSDictionary *chunk = [media command:@"media_chunk" arguments:@{@"transfer_id":token, @"offset":@(joined.length)}];
        require([chunk[@"offset"] unsignedIntegerValue] == joined.length, "consecutive chunk offset");
        NSData *bytes = [[NSData alloc] initWithBase64EncodedString:chunk[@"data"] options:0];
        require(bytes.length > 0 && bytes.length <= 65536, "bounded chunk bytes");
        [joined appendData:bytes]; [chunks addObject:chunk];
        require([chunk[@"done"] boolValue] == (joined.length == audio.length), "completion follows bytes");
    }
    require([joined isEqual:audio], "exact byte delivery");
    require([media command:@"media_poll" arguments:@{@"transfer_id":token}] == nil, "consumed transfer released");
    allowed = NO; [media close];
    NSDictionary *result = @{@"checks":@(checks), @"descriptor":poll[@"asset"], @"chunks":chunks,
        @"group":input[@"group"], @"download_calls":@0, @"private_client_objects":@0};
    NSData *output = [NSJSONSerialization dataWithJSONObject:result options:NSJSONWritingSortedKeys error:nil];
    [NSFileHandle.fileHandleWithStandardOutput writeData:output];
    return 0;
} }
