#import "emoticon_original.h"
#include <libxml/parser.h>
#include <memory>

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
    if (!found) return @"";
    NSMutableString *value = [NSMutableString new];
    for (xmlNode *part = found->children; part; part = part->next) {
        if (part->type != XML_TEXT_NODE || !part->content) return nil;
        NSString *text = [NSString stringWithUTF8String:reinterpret_cast<const char *>(part->content)];
        if (!text || value.length + text.length > 3000) return nil;
        [value appendString:text];
    }
    return [value copy];
}
xmlNode *directChild(xmlNode *parent, const char *name) {
    if (!parent) return nullptr;
    xmlNode *found = nullptr;
    for (xmlNode *node = parent->children; node; node = node->next) {
        if (node->type != XML_ELEMENT_NODE || !xmlStrEqual(node->name, BAD_CAST name)) continue;
        if (found || node->ns) return nullptr;
        found = node;
    }
    return found;
}
NSString *plainField(xmlNode *parent, const char *name) {
    xmlNode *field = directChild(parent, name);
    if (!field) return nil;
    NSMutableString *value = [NSMutableString new];
    for (xmlNode *node = field->children; node; node = node->next) {
        if (node->type == XML_COMMENT_NODE) continue;
        if ((node->type != XML_TEXT_NODE && node->type != XML_CDATA_SECTION_NODE) || !node->content) return nil;
        NSString *part = [NSString stringWithUTF8String:reinterpret_cast<const char *>(node->content)];
        if (!part) return nil;
        [value appendString:part];
        if ([value lengthOfBytesUsingEncoding:NSUTF8StringEncoding] > 128) return nil;
    }
    return value;
}
}

NSDictionary *wealAppEmoticonOriginalFields(NSString *xml) {
    if (![xml isKindOfClass:NSString.class] || [xml containsString:@"<!DOCTYPE"] || [xml containsString:@"<!ENTITY"]) return nil;
    NSData *bytes = [xml dataUsingEncoding:NSUTF8StringEncoding];
    if (!bytes.length || bytes.length > 65536) return nil;
    std::unique_ptr<xmlDoc, decltype(&xmlFreeDoc)> doc(
        xmlReadMemory(static_cast<const char *>(bytes.bytes), static_cast<int>(bytes.length), nullptr, "UTF-8",
            XML_PARSE_NONET | XML_PARSE_NOERROR | XML_PARSE_NOWARNING), xmlFreeDoc);
    if (!doc || doc->intSubset || doc->extSubset) return nil;
    xmlNode *root = xmlDocGetRootElement(doc.get());
    if (!named(root, "msg")) return nil;
    xmlNode *app = directChild(root, "appmsg");
    NSString *type = [plainField(app, "type") stringByTrimmingCharactersInSet:NSCharacterSet.whitespaceAndNewlineCharacterSet];
    if (![type isEqual:@"8"]) return nil;
    NSString *md5 = plainField(directChild(app, "appattach"), "emoticonmd5");
    if (md5.length != 32 || [md5 rangeOfString:@"^[a-fA-F0-9]{32}$" options:NSRegularExpressionSearch].location == NSNotFound)
        return nil;
    // totallen is the size of the original resource. It does not identify or
    // constrain the locally converted representation.
    return @{@"transport":@"native_emoticon_cache", @"md5":md5.lowercaseString, @"converted_cache":@YES};
}

NSDictionary *wealPublicEmoticonResource(NSString *url, NSString *md5) {
    if (![url isKindOfClass:NSString.class] || !url.length || url.length > 3000 ||
        ![md5 isKindOfClass:NSString.class] || (md5.length && (md5.length != 32 ||
        [md5 rangeOfString:@"^[a-fA-F0-9]{32}$" options:NSRegularExpressionSearch].location == NSNotFound))) return nil;
    for (NSUInteger i = 0; i < url.length; i++) {
        unichar c = [url characterAtIndex:i];
        if (c <= 32 || c >= 127 || c == '\\') return nil;
    }
    NSURLComponents *parts = [NSURLComponents componentsWithString:url];
    NSString *scheme = parts.scheme.lowercaseString, *host = parts.host.lowercaseString;
    if (!parts || ![@[@"http", @"https"] containsObject:scheme ?: @""] || !host.length || host.length > 253 ||
        parts.user != nil || parts.password != nil || parts.fragment != nil ||
        [host rangeOfString:@"^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$" options:NSRegularExpressionSearch].location == NSNotFound ||
        (parts.port && ![parts.port isEqual:[scheme isEqual:@"http"] ? @80 : @443])) return nil;
    for (NSString *label in [host componentsSeparatedByString:@"."])
        if (!label.length || label.length > 63 || [label hasPrefix:@"-"] || [label hasSuffix:@"-"]) return nil;
    BOOL legacy = [@[@"wxapp.tc.qq.com", @"vweixinf.tc.qq.com", @"vweixin.tc.qq.com"] containsObject:host];
    if (!legacy && ![host hasSuffix:@".qpic.cn"] && ![host hasSuffix:@".weixin.qq.com"]) return nil;
    // Match the existing Windows public-reader policy: three legacy CDN
    // origins may use advertised HTTP only with the message's MD5. Other
    // accepted origins use HTTPS. Never downgrade or follow a redirect.
    if (legacy && [scheme isEqual:@"http"] && !md5.length) return nil;
    parts.scheme = legacy ? scheme : @"https";
    parts.host = host; parts.port = nil;
    NSString *canonical = parts.URL.absoluteString;
    if (!canonical.length || canonical.length > 3000) return nil;
    return @{@"transport":@"public_emoticon", @"url":canonical, @"md5":md5.lowercaseString};
}

NSDictionary *wealEmoticonOriginalFields(NSString *xml, bool allowNativeCache) {
    if (![xml isKindOfClass:NSString.class] || [xml containsString:@"<!DOCTYPE"] || [xml containsString:@"<!ENTITY"]) return nil;
    NSData *bytes = [xml dataUsingEncoding:NSUTF8StringEncoding];
    if (!bytes.length || bytes.length > 20000) return nil;
    std::unique_ptr<xmlDoc, decltype(&xmlFreeDoc)> doc(
        xmlReadMemory(static_cast<const char *>(bytes.bytes), static_cast<int>(bytes.length), nullptr, "UTF-8",
            XML_PARSE_NONET | XML_PARSE_NOERROR | XML_PARSE_NOWARNING), xmlFreeDoc);
    if (!doc || doc->intSubset || doc->extSubset) return nil;
    xmlNode *root = xmlDocGetRootElement(doc.get()), *emoji = nullptr;
    if (named(root, "emoji")) emoji = root;
    else if (named(root, "msg")) {
        for (xmlNode *node = root->children; node; node = node->next) {
            if (node->type != XML_ELEMENT_NODE || !xmlStrEqual(node->name, BAD_CAST "emoji")) continue;
            if (!named(node, "emoji") || emoji) return nil;
            emoji = node;
        }
    }
    if (!emoji) return nil;
    for (xmlNode *child = emoji->children; child; child = child->next)
        if (child->type == XML_ELEMENT_NODE) return nil;
    for (xmlAttr *attr = emoji->properties; attr; attr = attr->next) if (attr->ns) return nil;
    // EmojiInfo parsers 270604/0x4105da0 and 270645/0x4215960 consume
    // Message+0x118, with matching direct-node and field semantics. We use
    // only direct public cdnurl/md5; encrypturl/thumburl are not substitutes.
    NSString *md5 = attribute(emoji, "md5");
    NSDictionary *publicResource = wealPublicEmoticonResource(attribute(emoji, "cdnurl"), md5);
    if (publicResource) return publicResource;
    if (allowNativeCache && [md5 isKindOfClass:NSString.class] && md5.length == 32 &&
        [md5 rangeOfString:@"^[a-fA-F0-9]{32}$" options:NSRegularExpressionSearch].location != NSNotFound)
        return @{@"transport":@"native_emoticon_cache", @"md5":md5.lowercaseString};
    return nil;
}
