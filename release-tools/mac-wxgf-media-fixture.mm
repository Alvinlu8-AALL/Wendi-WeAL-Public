// Exercise owned public-response bytes. Never make a request or load a client.
#import "../weal/native/macos/capture/public_emoticon.mm"
#import "../weal/native/macos/session/media.h"
#include <cstdio>
#include <cstdlib>

bool wealPublicEmoticonOriginalValid(const WEALNativeAttachment &) { std::abort(); }

int main(int argc, const char *argv[]) {
    @autoreleasepool {
        unsigned checks = 0;
        auto check = [&](bool ok, const char *name) {
            if (!ok) { std::fprintf(stderr, "FAILED: %s\n", name); std::exit(1); }
            ++checks;
        };
        if (argc != 2) return 2;
        NSData *original = [NSData dataWithContentsOfFile:@(argv[1])];
        check(original.length == 7492, "owned source");
        NSString *mime = @"image/x-wxgf";
        BOOL (^active)(void) = ^BOOL { return YES; };
        check([validatedMime(original, YES, active) isEqual:mime], "verified plaintext can reach the decoder");
        check(!validatedMime(original, NO, active), "missing original digest does not admit WXGF");
        check(!validatedMime(original, YES, ^BOOL { return NO; }), "revoked original");
        NSMutableData *tooLarge = [original mutableCopy];
        tooLarge.length = 1024 * 1024 + 1;
        check(!validatedMime(tooLarge, YES, active), "classification input bound");

        NSDictionary *scope = @{@"self_id":@"wxid_fixture_self", @"login_session_id":@"fixture",
            @"desktop_instance":@"fixture-desktop"};
        NSString *sender = @"wxid_fixture_peer", *chat = @"fixture@chatroom", *messageID = @"18446744073709551614";
        NSMutableDictionary *header = [scope mutableCopy];
        [header addEntriesFromDictionary:@{@"native_type":@47, @"from_wxid":chat, @"to_wxid":scope[@"self_id"],
            @"sender_wxid":sender, @"message_id":messageID, @"time":@1700000000}];
        NSMutableDictionary *request = [@{@"self_id":scope[@"self_id"], @"conversation_id":chat, @"sender_wxid":sender,
            @"kind":@"emoticon", @"server_id":messageID, @"max_bytes":@(2 * 1024 * 1024)} mutableCopy];
        NSMutableDictionary *asset = [@{@"scope":scope, @"header":header, @"bytes":original, @"mime":mime,
            @"transport":@"public_https", @"native_download":@NO} mutableCopy];
        NSDictionary *reply = wealMediaReply(asset, request, scope);
        NSDictionary *descriptor = reply[@"descriptor"];
        check([reply[@"bytes"] isEqual:original] && [descriptor[@"mime"] isEqual:mime], "original bytes preserved");
        check([descriptor[@"sha256"] isEqual:@"c4fc05505a46fe2a67893d467caba715b189a02a1c43c6f243fdc633795366b5"],
              "exact SHA-256");
        check(wealMediaDescriptorMatches(descriptor, header, request, scope), "descriptor passed before reading bytes");
        NSDictionary *wrongScope = @{@"self_id":scope[@"self_id"], @"login_session_id":@"other"};
        check(!wealMediaReply(asset, request, wrongScope), "different login");
        request[@"server_id"] = @"18446744073709551613";
        check(!wealMediaReply(asset, request, scope) &&
              !wealMediaDescriptorMatches(descriptor, header, request, scope), "different original");
        request[@"server_id"] = messageID;
        asset[@"transport"] = @"other";
        check(!wealMediaReply(asset, request, scope), "unrecognized source");
        asset[@"transport"] = @"public_https";
        asset[@"bytes"] = tooLarge;
        check(!wealMediaReply(asset, request, scope), "reply input bound");
        NSMutableDictionary *oversize = [descriptor mutableCopy];
        oversize[@"size"] = @(tooLarge.length);
        check(!wealMediaDescriptorMatches(oversize, header, request, scope), "descriptor input bound");
        std::printf("{\"checks\":%u,\"network_used\":false,\"wechat_loaded\":false}\n", checks);
    }
    return 0;
}
