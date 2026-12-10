#import "native_emoticon.h"
#import "native_emoticon_cache.h"
#import "../receive/emoticon_original.h"
#import "../session/media.h"
#include <atomic>
#include <utility>

namespace { std::atomic<uintptr_t> prepared{0}; }

bool wealPrepareNativeEmoticonAtStartup(const WEALCaptureImage &image) {
#if defined(__arm64__)
    if (!image.base || (image.profile != &weal::capture::profiles[1] &&
        image.profile != &weal::capture::profiles[2])) return false;
    uintptr_t empty = 0;
    return prepared.compare_exchange_strong(empty, image.base) || empty == image.base;
#else
    (void)image;
    return false;
#endif
}
uintptr_t wealNativeEmoticonBase(void) { return prepared.load(); }

bool wealPublicEmoticonOriginalValid(const WEALNativeAttachment &original) {
    if (original.origin != WEALNativeAttachmentOrigin::PublicEmoticon270604 || original.nativeType != 47 ||
        !original.imageBase || original.imageBase != wealNativeEmoticonBase() || original.fileName ||
        !original.fileID.empty() || !original.aesKey.empty() || original.expectedBytes || original.fileType) return false;
    NSDictionary *resource = wealPublicEmoticonResource(original.publicURL, original.publicMD5);
    return resource && [resource[@"url"] isEqual:original.publicURL] && [resource[@"md5"] isEqual:original.publicMD5];
}

bool wealNativeEmoticonAttachment(NSDictionary *decoded, NSDictionary *scope,
                                 uintptr_t imageBase, WEALNativeAttachment &output) {
    output = {};
    if (!imageBase || imageBase != wealNativeEmoticonBase() || ![decoded isKindOfClass:NSDictionary.class] ||
        (!([decoded[@"native_type"] isEqual:@49] && [decoded[@"native_subtype"] isEqual:@8]) &&
         ![decoded[@"native_type"] isEqual:@47])) return false;
    NSDictionary *header = wealMediaEvent(decoded, scope), *fields = decoded[@"weal_native_attachment"];
    if (!header || ![fields isKindOfClass:NSDictionary.class]) return false;
    if ([fields[@"transport"] isEqual:@"native_emoticon_cache"]) {
        WEALNativeAttachment result;
        result.origin = WEALNativeAttachmentOrigin::CachedEmoticon270645;
        result.imageBase = imageBase; result.scope = [scope copy]; result.nativeType = [decoded[@"native_type"] unsignedIntValue];
        result.convertedEmoticon = result.nativeType == 49 && [fields[@"converted_cache"] isEqual:@YES];
        result.conversation = [header[@"target_id"] copy]; result.sender = [header[@"sender_wxid"] copy];
        result.serverID = [header[@"message_id"] copy]; result.publicMD5 = [fields[@"md5"] copy];
        if (!wealCachedEmoticonOriginalValid(result)) return false;
        output = std::move(result); return true;
    }
    if (![decoded[@"native_type"] isEqual:@47] || ![fields[@"transport"] isEqual:@"public_emoticon"]) return false;
    NSDictionary *resource = wealPublicEmoticonResource(fields[@"url"], fields[@"md5"]);
    if (!resource) return false;
    WEALNativeAttachment result;
    result.origin = WEALNativeAttachmentOrigin::PublicEmoticon270604;
    result.imageBase = imageBase; result.scope = [scope copy]; result.nativeType = 47;
    result.conversation = [header[@"target_id"] copy]; result.sender = [header[@"sender_wxid"] copy];
    result.serverID = [header[@"message_id"] copy];
    result.publicURL = [resource[@"url"] copy]; result.publicMD5 = [resource[@"md5"] copy];
    if (!wealPublicEmoticonOriginalValid(result)) return false;
    output = std::move(result);
    return true;
}
