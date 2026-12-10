#pragma once
#import "../voice-format.h"
#include <libxml/parser.h>
#include <memory>

namespace weal::voice {
inline bool named(xmlNode *node, const char *name) {
    return node && node->type == XML_ELEMENT_NODE && !node->ns && xmlStrEqual(node->name, BAD_CAST name);
}
inline NSString *attribute(xmlNode *node, const char *name) {
    xmlAttr *found = nullptr;
    for (xmlAttr *item = node->properties; item; item = item->next) {
        if (!xmlStrEqual(item->name, BAD_CAST name)) continue;
        if (found || item->ns) return nil;
        found = item;
    }
    if (!found) return @"";
    if (!found->children || found->children->next || found->children->type != XML_TEXT_NODE) return nil;
    return [NSString stringWithUTF8String:reinterpret_cast<const char *>(found->children->content)];
}
inline bool decimal(NSString *text, uint64_t limit, uint64_t &value) {
    if (!text.length || text.length > 10) return false;
    value = 0;
    for (NSUInteger i = 0; i < text.length; ++i) {
        unichar c = [text characterAtIndex:i];
        if (c < '0' || c > '9') return false;
        value = value * 10 + c - '0';
        if (value > limit) return false;
    }
    return value > 0;
}
inline NSDictionary *metadata(NSString *xml, NSData *audio) {
    NSString *mime = wealVoiceContainer(audio);
    if (!mime || ![xml isKindOfClass:NSString.class] || [xml containsString:@"<!DOCTYPE"] ||
        [xml containsString:@"<!ENTITY"]) return nil;
    NSData *body = [xml dataUsingEncoding:NSUTF8StringEncoding];
    if (!body.length || body.length > 16384) return nil;
    std::unique_ptr<xmlDoc, decltype(&xmlFreeDoc)> doc(xmlReadMemory(static_cast<const char *>(body.bytes),
        static_cast<int>(body.length), nullptr, "UTF-8", XML_PARSE_NONET | XML_PARSE_NOERROR | XML_PARSE_NOWARNING), xmlFreeDoc);
    if (!doc || doc->intSubset || doc->extSubset) return nil;
    xmlNode *root = xmlDocGetRootElement(doc.get()), *voice = nullptr;
    if (named(root, "voicemsg")) voice = root;
    else if (named(root, "msg")) {
        for (xmlNode *node = root->children; node; node = node->next) {
            if (node->type != XML_ELEMENT_NODE) continue;
            if (!named(node, "voicemsg") || voice) return nil;
            voice = node;
        }
    }
    if (!voice) return nil;
    for (xmlNode *node = voice->children; node; node = node->next) if (node->type == XML_ELEMENT_NODE) return nil;
    NSString *end = attribute(voice, "endflag"), *cancel = attribute(voice, "cancelflag");
    if (!end || !cancel || (end.length && ![end isEqual:@"1"]) || (cancel.length && ![cancel isEqual:@"0"])) return nil;
    uint64_t duration = 0, declared = 0;
    if (!decimal(attribute(voice, "voicelength"), 60000, duration)) return nil;
    NSString *length = attribute(voice, "length");
    if (!length || (length.length && (!decimal(length, 262144, declared) || declared != audio.length))) return nil;
    return @{@"mime":mime, @"duration_ms":@(duration), @"size":@(audio.length)};
}
}
