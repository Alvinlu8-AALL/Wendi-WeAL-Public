#import "native_image.h"
#import "../session/media.h"
#include "../identifiers.h"
#include <utility>

namespace {
bool opaque(id value, NSUInteger limit) {
    return [value isKindOfClass:NSString.class] && [value length] &&
        [value lengthOfBytesUsingEncoding:NSUTF8StringEncoding] <= limit &&
        [value rangeOfCharacterFromSet:NSCharacterSet.controlCharacterSet].location == NSNotFound &&
        [value rangeOfCharacterFromSet:NSCharacterSet.whitespaceAndNewlineCharacterSet].location == NSNotFound;
}
bool sizeValue(id value) {
    return [value isKindOfClass:NSNumber.class] && CFGetTypeID((__bridge CFTypeRef)value) != CFBooleanGetTypeID() &&
        !CFNumberIsFloatType((__bridge CFNumberRef)value) && [value compare:@0] == NSOrderedDescending &&
        [value compare:@(64 * 1024 * 1024)] != NSOrderedDescending;
}
}

bool wealNativeImageAttachment(NSDictionary *decoded, NSDictionary *scope,
                               uintptr_t imageBase, WEALNativeAttachment &output) {
    output = {};
    if (!imageBase || !wealNativeImageDownloadBase || imageBase != wealNativeImageDownloadBase() ||
        ![decoded isKindOfClass:NSDictionary.class] || ![decoded[@"native_type"] isEqual:@3]) return false;
    NSDictionary *header = wealMediaEvent(decoded, scope);
    NSDictionary *fields = decoded[@"weal_native_attachment"];
    if (!header || ![fields isKindOfClass:NSDictionary.class] ||
        ![fields[@"transport"] isEqual:@"c2c_cdn"] || !opaque(fields[@"aes_key"], 256)) return false;
    NSArray *variants = fields[@"variants"];
    if (![variants isKindOfClass:NSArray.class] || !variants.count || variants.count > 2) return false;
    NSDictionary *original = nil, *standard = nil;
    for (id candidate in variants) {
        if (![candidate isKindOfClass:NSDictionary.class] || !opaque(candidate[@"file_id"], 65536) ||
            !sizeValue(candidate[@"expected_bytes"])) return false;
        NSString *fileID = candidate[@"file_id"];
        // 400b844 selects the separate HTTP path. It must never reach the CDN
        // request just because its XML attribute happens to be named *imgurl.
        if ([fileID.lowercaseString hasPrefix:@"http://"] || [fileID.lowercaseString hasPrefix:@"https://"]) return false;
        if ([candidate[@"variant"] isEqual:@"original"] && !original) original = candidate;
        else if ([candidate[@"variant"] isEqual:@"standard"] && !standard) standard = candidate;
        else return false;
    }
    // Prefer the full original when supplied; otherwise select the explicitly
    // identified standard variant. Never substitute a thumbnail or retry a
    // failed original with another credential behind the caller's back.
    NSDictionary *chosen = original ?: standard;
    if (!chosen) return false;
    WEALNativeAttachment result;
    result.origin = WEALNativeAttachmentOrigin::Image270604;
    result.imageBase = imageBase;
    result.scope = [scope copy];
    result.conversation = [header[@"target_id"] copy];
    result.sender = [header[@"sender_wxid"] copy];
    result.serverID = [header[@"message_id"] copy];
    result.nativeType = 3;
    result.fileID = [chosen[@"file_id"] UTF8String];
    result.aesKey = [fields[@"aes_key"] UTF8String];
    // 2ade0c4 -> 2ae0350 -> 2bbfdf0: image variant 3 becomes CDN
    // type 1; variant 2 becomes type 2. The request retains app=-1 and
    // business=0. 400ccb8 writes chat type 1 for @chatroom, 0 otherwise.
    result.fileType = chosen == original ? 1 : 2;
    result.app = -1; result.business = 0;
    result.chatType = weal::room(weal::identifierBytes(result.conversation)) ? 1 : 0;
    result.expectedBytes = [chosen[@"expected_bytes"] unsignedLongLongValue];
    output = std::move(result);
    return true;
}
