#import "native_file.h"
#import "../session/media.h"
#include "../identifiers.h"
#include <utility>

bool wealNativeFileAttachment(NSDictionary *decoded, NSDictionary *scope,
                              uintptr_t imageBase, WEALNativeAttachment &output) {
    output = {};
    if (!imageBase || !wealNativeFileDownloadBase || imageBase != wealNativeFileDownloadBase() ||
        ![decoded isKindOfClass:NSDictionary.class] || ![decoded[@"native_type"] isEqual:@49]) return false;
    NSDictionary *header = wealMediaEvent(decoded, scope), *fields = decoded[@"weal_native_attachment"];
    if (!header || ![fields isKindOfClass:NSDictionary.class] || ![fields[@"transport"] isEqual:@"c2c_cdn"] ||
        ![fields[@"file_name"] isEqual:decoded[@"file_name"]]) return false;
    for (NSString *key in @[@"file_id", @"aes_key"]) {
        id value = fields[key];
        if (![value isKindOfClass:NSString.class] || ![value length] ||
            [value lengthOfBytesUsingEncoding:NSUTF8StringEncoding] > ([key isEqual:@"file_id"] ? 65536U : 256U) ||
            [value rangeOfCharacterFromSet:NSCharacterSet.controlCharacterSet].location != NSNotFound ||
            [value rangeOfCharacterFromSet:NSCharacterSet.whitespaceAndNewlineCharacterSet].location != NSNotFound) return false;
    }
    NSString *file = fields[@"file_id"];
    if ([file.lowercaseString hasPrefix:@"http://"] || [file.lowercaseString hasPrefix:@"https://"]) return false;
    id size = fields[@"expected_bytes"];
    NSUInteger limit = [wealMediaFileContentKind(decoded[@"file_name"]) isEqual:@"emoticon"] ? 2 * 1024 * 1024 : 8 * 1024 * 1024;
    if (![size isKindOfClass:NSNumber.class] || CFGetTypeID((__bridge CFTypeRef)size) == CFBooleanGetTypeID() ||
        CFNumberIsFloatType((__bridge CFNumberRef)size) || [size compare:@0] != NSOrderedDescending ||
        [size compare:@(limit)] == NSOrderedDescending) return false;
    WEALNativeAttachment result;
    result.origin = WEALNativeAttachmentOrigin::File270604;
    result.imageBase = imageBase; result.scope = [scope copy];
    result.conversation = [header[@"target_id"] copy]; result.sender = [header[@"sender_wxid"] copy];
    result.serverID = [header[@"message_id"] copy]; result.fileName = [decoded[@"file_name"] copy]; result.nativeType = 49;
    result.fileID = file.UTF8String; result.aesKey = [fields[@"aes_key"] UTF8String];
    // Variant 103: 2ade7c0 -> 2ae1258 initially chooses 5, but the
    // actual non-HTTP file task 2bb9e24 overrides the submitted type to 7.
    result.fileType = 7; result.app = -1; result.business = 0;
    result.chatType = weal::room(weal::identifierBytes(result.conversation)) ? 1 : 0;
    result.expectedBytes = [size unsignedLongLongValue];
    output = std::move(result);
    return true;
}
