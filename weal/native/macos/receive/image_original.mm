#import "image_original.h"
#include <libxml/parser.h>
#include <charconv>
#include <memory>
#include <string_view>

namespace {
bool named(xmlNode *node, const char *name) {
    return node && node->type == XML_ELEMENT_NODE && !node->ns &&
        xmlStrEqual(node->name, BAD_CAST name);
}
NSString *attribute(xmlNode *node, const char *name) {
    xmlAttr *found = nullptr;
    for (xmlAttr *attr = node->properties; attr; attr = attr->next) {
        if (!xmlStrEqual(attr->name, BAD_CAST name)) continue;
        if (found || attr->ns) return nil;
        found = attr;
    }
    if (!found) return nil;
    NSMutableString *value = [NSMutableString new];
    for (xmlNode *part = found->children; part; part = part->next) {
        if (part->type != XML_TEXT_NODE || !part->content) return nil;
        NSString *text = [NSString stringWithUTF8String:reinterpret_cast<const char *>(part->content)];
        if (!text || value.length + text.length > 65536) return nil;
        [value appendString:text];
    }
    return [value copy];
}
bool opaque(NSString *value, NSUInteger maximum) {
    if (!value.length || [value lengthOfBytesUsingEncoding:NSUTF8StringEncoding] > maximum) return false;
    return [value rangeOfCharacterFromSet:NSCharacterSet.controlCharacterSet].location == NSNotFound &&
        [value rangeOfCharacterFromSet:NSCharacterSet.whitespaceAndNewlineCharacterSet].location == NSNotFound;
}
NSNumber *sizeValue(NSString *value) {
    if (!value.length || value.length > 10 || [value characterAtIndex:0] == '0') return nil;
    const char *bytes = value.UTF8String;
    if (!bytes) return nil;
    std::string_view text(bytes);
    uint64_t size = 0;
    auto parsed = std::from_chars(text.data(), text.data() + text.size(), size);
    if (parsed.ec != std::errc{} || parsed.ptr != text.data() + text.size() || !size || size > 64 * 1024 * 1024) return nil;
    return @(size);
}
}

NSDictionary *wealImageOriginalFields(NSString *xml) {
    // 270390: 45ec1b0 reads Message+130; 270604: 4114a00 reads Message+118.
    // The direct msg/img attributes
    // aeskey, cdnbigimgurl/hdlength and cdnmidimgurl/length populate distinct
    // fields. Never take nested quoted XML, thumbnail fields or PD overrides.
    if (![xml isKindOfClass:NSString.class] || [xml containsString:@"<!DOCTYPE"] ||
        [xml containsString:@"<!ENTITY"]) return nil;
    NSData *bytes = [xml dataUsingEncoding:NSUTF8StringEncoding];
    if (!bytes.length || bytes.length > 65536) return nil;
    std::unique_ptr<xmlDoc, decltype(&xmlFreeDoc)> doc(
        xmlReadMemory(static_cast<const char *>(bytes.bytes), static_cast<int>(bytes.length),
            nullptr, "UTF-8", XML_PARSE_NONET | XML_PARSE_NOERROR | XML_PARSE_NOWARNING), xmlFreeDoc);
    if (!doc || doc->intSubset || doc->extSubset) return nil;
    xmlNode *root = xmlDocGetRootElement(doc.get()), *image = nullptr;
    if (!named(root, "msg")) return nil;
    for (xmlNode *child = root->children; child; child = child->next) {
        if (!named(child, "img")) continue;
        if (image) return nil;
        image = child;
    }
    if (!image) return nil;
    // 270604 also has TP/HTTP and nested override branches. This adapter only
    // describes the direct C2C CDN form; do not mix its AES key/length with an
    // alternate transport's file ID. Reject those forms as a whole.
    for (xmlNode *child = image->children; child; child = child->next)
        if (child->type == XML_ELEMENT_NODE) return nil;
    for (xmlAttr *attr = image->properties; attr; attr = attr->next) {
        if (attr->ns) return nil;
        if (xmlStrncmp(attr->name, BAD_CAST "tp", 2) == 0 && attribute(image, reinterpret_cast<const char *>(attr->name)).length)
            return nil;
    }
    NSString *key = attribute(image, "aeskey");
    if (!opaque(key, 256)) return nil;
    NSMutableArray *variants = [NSMutableArray new];
    // Preserve the distinction; callers must explicitly choose a supported
    // variant. Absence of an original must never silently select a thumbnail.
    for (NSDictionary *spec in @[
        @{@"variant":@"original", @"file":@"cdnbigimgurl", @"size":@"hdlength"},
        @{@"variant":@"standard", @"file":@"cdnmidimgurl", @"size":@"length"}]) {
        NSString *file = attribute(image, [spec[@"file"] UTF8String]);
        NSNumber *length = sizeValue(attribute(image, [spec[@"size"] UTF8String]));
        if (!file.length) continue;
        // A present but invalid original is not permission to silently choose
        // a different variant. Only an absent file ID permits that fallback.
        if (!opaque(file, 65536) || !length) return nil;
        if ([file.lowercaseString hasPrefix:@"http://"] || [file.lowercaseString hasPrefix:@"https://"]) return nil;
        [variants addObject:@{@"variant":spec[@"variant"], @"file_id":file, @"expected_bytes":length}];
    }
    if (!variants.count) return nil;
    // Native consumes the CDN key. Pixel encoding is established only by the
    // post-download decoder, never inferred from XML or a file extension.
    return @{@"transport":@"c2c_cdn", @"aes_key":key, @"variants":[variants copy]};
}
