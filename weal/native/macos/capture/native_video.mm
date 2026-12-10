#import "native_video.h"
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

bool wealNativeVideoAttachment(NSDictionary *decoded, NSDictionary *scope,
                               uintptr_t imageBase, WEALNativeAttachment &output) {
    output = {};
    if (!imageBase || !wealNativeVideoDownloadBase || imageBase != wealNativeVideoDownloadBase() ||
        ![decoded isKindOfClass:NSDictionary.class] || ![decoded[@"native_type"] isEqual:@43]) return false;
    NSDictionary *header = wealMediaEvent(decoded, scope), *fields = decoded[@"weal_native_attachment"];
    if (!header || ![fields isKindOfClass:NSDictionary.class] || ![fields[@"transport"] isEqual:@"c2c_cdn"]) return false;
    NSArray *variants = fields[@"variants"];
    if (![variants isKindOfClass:NSArray.class] || !variants.count || variants.count > 2) return false;
    NSDictionary *original = nil, *standard = nil;
    for (id candidate in variants) {
        if (![candidate isKindOfClass:NSDictionary.class] || !opaque(candidate[@"file_id"], 65536) ||
            !opaque(candidate[@"aes_key"], 256) || !sizeValue(candidate[@"expected_bytes"])) return false;
        NSString *file = candidate[@"file_id"];
        if ([file.lowercaseString hasPrefix:@"http://"] || [file.lowercaseString hasPrefix:@"https://"]) return false;
        if ([candidate[@"variant"] isEqual:@"original"] && !original) original = candidate;
        else if ([candidate[@"variant"] isEqual:@"standard"] && !standard) standard = candidate;
        else return false;
    }
    NSDictionary *chosen = original ?: standard;
    // The host's MP4 delivery limit is 16 MiB. No truncation, thumbnail
    // substitution or covert lower-quality retry when an original is too big.
    if (!chosen || [chosen[@"expected_bytes"] unsignedLongLongValue] > 16 * 1024 * 1024) return false;
    WEALNativeAttachment result;
    result.origin = WEALNativeAttachmentOrigin::Video270604;
    result.imageBase = imageBase; result.scope = [scope copy];
    result.conversation = [header[@"target_id"] copy]; result.sender = [header[@"sender_wxid"] copy];
    result.serverID = [header[@"message_id"] copy]; result.nativeType = 43;
    result.fileID = [chosen[@"file_id"] UTF8String]; result.aesKey = [chosen[@"aes_key"] UTF8String];
    // 2adf4e4 -> 2ae1bc4 -> 2bcc0e4: both CDN video variants use
    // type 4; raw (variant 33) sets app=11, standard (32) retains -1.
    result.fileType = 4; result.app = chosen == original ? 11 : -1; result.business = 0;
    result.chatType = weal::room(weal::identifierBytes(result.conversation)) ? 1 : 0;
    result.expectedBytes = [chosen[@"expected_bytes"] unsignedLongLongValue];
    output = std::move(result);
    return true;
}
