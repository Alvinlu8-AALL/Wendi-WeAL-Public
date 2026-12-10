#import "file_original.h"
#import "../file-name.h"
#include <libxml/parser.h>
#include <charconv>
#include <memory>
#include <string_view>

namespace {
bool named(xmlNode *node, const char *name) {
    return node && node->type == XML_ELEMENT_NODE && !node->ns && xmlStrEqual(node->name, BAD_CAST name);
}
// A namespaced or duplicate child with the requested local name is ambiguous.
xmlNode *child(xmlNode *parent, const char *name, bool &valid) {
    xmlNode *result = nullptr;
    for (xmlNode *node = parent ? parent->children : nullptr; node; node = node->next) {
        if (node->type != XML_ELEMENT_NODE || !xmlStrEqual(node->name, BAD_CAST name)) continue;
        if (node->ns || result) { valid = false; return nullptr; }
        result = node;
    }
    return result;
}
NSString *text(xmlNode *node, bool &valid) {
    if (!node) return nil;
    NSMutableString *value = [NSMutableString new];
    for (xmlNode *part = node->children; part; part = part->next) {
        if ((part->type != XML_TEXT_NODE && part->type != XML_CDATA_SECTION_NODE) || !part->content) {
            valid = false; return nil;
        }
        NSString *item = [NSString stringWithUTF8String:reinterpret_cast<const char *>(part->content)];
        if (!item || value.length + item.length > 65536) { valid = false; return nil; }
        [value appendString:item];
    }
    return [value copy];
}
bool opaque(NSString *value, NSUInteger limit) {
    return value.length && [value lengthOfBytesUsingEncoding:NSUTF8StringEncoding] <= limit &&
        [value rangeOfCharacterFromSet:NSCharacterSet.controlCharacterSet].location == NSNotFound &&
        [value rangeOfCharacterFromSet:NSCharacterSet.whitespaceAndNewlineCharacterSet].location == NSNotFound;
}
}

NSDictionary *wealFileOriginalFields(NSString *xml) {
    if (![xml isKindOfClass:NSString.class] || [xml containsString:@"<!DOCTYPE"] || [xml containsString:@"<!ENTITY"]) return nil;
    NSData *bytes = [xml dataUsingEncoding:NSUTF8StringEncoding];
    if (!bytes.length || bytes.length > 65536) return nil;
    std::unique_ptr<xmlDoc, decltype(&xmlFreeDoc)> doc(
        xmlReadMemory(static_cast<const char *>(bytes.bytes), static_cast<int>(bytes.length), nullptr, "UTF-8",
            XML_PARSE_NONET | XML_PARSE_NOERROR | XML_PARSE_NOWARNING), xmlFreeDoc);
    if (!doc || doc->intSubset || doc->extSubset) return nil;
    bool valid = true;
    xmlNode *root = xmlDocGetRootElement(doc.get());
    xmlNode *app = named(root, "appmsg") ? root : (named(root, "msg") ? child(root, "appmsg", valid) : nullptr);
    if (!valid || !app || child(app, "refermsg", valid)) return nil;
    NSString *type = text(child(app, "type", valid), valid);
    NSString *name = text(child(app, "title", valid), valid);
    if (!valid || ![type isEqual:@"6"]) return nil;
    name = [name stringByTrimmingCharactersInSet:NSCharacterSet.whitespaceAndNewlineCharacterSet];
    if (!wealValidMediaFileName(name)) return nil;
    xmlNode *attach = child(app, "appattach", valid);
    if (!valid || !attach) return nil;
    // TP fields override the ordinary CDN tuple in 40fbf64. Reject that
    // transport even if the XML also carries a plausible ordinary file ID.
    for (xmlNode *node = attach->children; node; node = node->next) {
        if (node->type != XML_ELEMENT_NODE) continue;
        if (node->ns) return nil;
        if (xmlStrncmp(node->name, BAD_CAST "tp", 2) == 0 && text(node, valid).length) return nil;
    }
    NSString *file = text(child(attach, "cdnattachurl", valid), valid);
    NSString *key = text(child(attach, "aeskey", valid), valid);
    NSString *length = text(child(attach, "totallen", valid), valid);
    NSString *extension = text(child(attach, "fileext", valid), valid);
    if (!valid || !opaque(file, 65536) || !opaque(key, 256) || !length.length || length.length > 10 ||
        [length characterAtIndex:0] == '0' || !length.UTF8String ||
        [file.lowercaseString hasPrefix:@"http://"] || [file.lowercaseString hasPrefix:@"https://"] ||
        (extension.length && ![extension.lowercaseString isEqual:name.pathExtension.lowercaseString])) return nil;
    std::string_view number(length.UTF8String);
    uint64_t count = 0;
    auto parsed = std::from_chars(number.data(), number.data() + number.size(), count);
    NSUInteger limit = [wealMediaFileContentKind(name) isEqual:@"emoticon"] ? 2 * 1024 * 1024 : 8 * 1024 * 1024;
    if (parsed.ec != std::errc{} || parsed.ptr != number.data() + number.size() || !count || count > limit) return nil;
    // Never substitute attachid, thumbnail credentials or a URL for this tuple.
    return @{@"transport":@"c2c_cdn", @"file_id":file, @"aes_key":key,
        @"expected_bytes":@(count), @"file_name":name};
}
