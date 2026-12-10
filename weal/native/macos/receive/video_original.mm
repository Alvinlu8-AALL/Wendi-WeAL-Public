#import "video_original.h"
#include <libxml/parser.h>
#include <charconv>
#include <memory>
#include <string_view>

namespace {
bool named(xmlNode *node, const char *name) {
    return node && node->type == XML_ELEMENT_NODE && !node->ns && xmlStrEqual(node->name, BAD_CAST name);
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
bool opaque(NSString *value, NSUInteger limit) {
    return value.length && [value lengthOfBytesUsingEncoding:NSUTF8StringEncoding] <= limit &&
        [value rangeOfCharacterFromSet:NSCharacterSet.controlCharacterSet].location == NSNotFound &&
        [value rangeOfCharacterFromSet:NSCharacterSet.whitespaceAndNewlineCharacterSet].location == NSNotFound;
}
NSNumber *sizeValue(NSString *value) {
    if (!value.length || value.length > 10 || [value characterAtIndex:0] == '0' || !value.UTF8String) return nil;
    std::string_view text(value.UTF8String);
    uint64_t size = 0;
    auto parsed = std::from_chars(text.data(), text.data() + text.size(), size);
    if (parsed.ec != std::errc{} || parsed.ptr != text.data() + text.size() || !size || size > 64 * 1024 * 1024) return nil;
    return @(size);
}
}

NSDictionary *wealVideoOriginalFields(NSString *xml) {
    // 41490c0 populates separate raw and standard VideoInfo credentials.
    // Do not use fromusername as routing authority or borrow thumbnail keys.
    if (![xml isKindOfClass:NSString.class] || [xml containsString:@"<!DOCTYPE"] || [xml containsString:@"<!ENTITY"]) return nil;
    NSData *bytes = [xml dataUsingEncoding:NSUTF8StringEncoding];
    if (!bytes.length || bytes.length > 65536) return nil;
    std::unique_ptr<xmlDoc, decltype(&xmlFreeDoc)> doc(
        xmlReadMemory(static_cast<const char *>(bytes.bytes), static_cast<int>(bytes.length), nullptr, "UTF-8",
            XML_PARSE_NONET | XML_PARSE_NOERROR | XML_PARSE_NOWARNING), xmlFreeDoc);
    if (!doc || doc->intSubset || doc->extSubset) return nil;
    xmlNode *root = xmlDocGetRootElement(doc.get()), *video = nullptr;
    if (!named(root, "msg")) return nil;
    for (xmlNode *node = root->children; node; node = node->next) {
        if (!named(node, "videomsg")) continue;
        if (video) return nil;
        video = node;
    }
    if (!video) return nil;
    for (xmlNode *child = video->children; child; child = child->next)
        if (child->type == XML_ELEMENT_NODE) return nil;
    // TP overrides use a distinct transport; the ordinary CDN tuple is not
    // valid for them, including when ordinary fields also exist in the XML.
    for (xmlAttr *attr = video->properties; attr; attr = attr->next) {
        if (attr->ns) return nil;
        if (xmlStrncmp(attr->name, BAD_CAST "tp", 2) == 0 && attribute(video, reinterpret_cast<const char *>(attr->name)).length)
            return nil;
    }
    NSMutableArray *variants = [NSMutableArray new];
    for (NSDictionary *spec in @[
        @{@"variant":@"original", @"file":@"cdnrawvideourl", @"key":@"cdnrawvideoaeskey", @"size":@"rawlength"},
        @{@"variant":@"standard", @"file":@"cdnvideourl", @"key":@"aeskey", @"size":@"length"}]) {
        NSString *file = attribute(video, [spec[@"file"] UTF8String]);
        if (!file.length) continue;
        NSString *key = attribute(video, [spec[@"key"] UTF8String]);
        NSNumber *size = sizeValue(attribute(video, [spec[@"size"] UTF8String]));
        if (!opaque(file, 65536) || !opaque(key, 256) || !size ||
            [file.lowercaseString hasPrefix:@"http://"] || [file.lowercaseString hasPrefix:@"https://"]) return nil;
        [variants addObject:@{@"variant":spec[@"variant"], @"file_id":file, @"aes_key":key, @"expected_bytes":size}];
    }
    return variants.count ? @{@"transport":@"c2c_cdn", @"variants":[variants copy]} : nil;
}
