#import "text_quote.h"
#include "../identifiers.h"
#include <libxml/parser.h>
#include <charconv>
#include <limits>
#include <memory>

namespace {
bool named(xmlNode *node, const char *name) {
    return node && node->type == XML_ELEMENT_NODE && !node->ns &&
        xmlStrEqual(node->name, BAD_CAST name);
}

xmlNode *onlyChild(xmlNode *parent, const char *name, bool *present = nullptr) {
    xmlNode *found = nullptr;
    if (present) *present = false;
    for (xmlNode *child = parent ? parent->children : nullptr; child; child = child->next) {
        if (!named(child, name)) continue;
        if (present) *present = true;
        if (found) return nullptr;
        found = child;
    }
    return found;
}

NSString *plainField(xmlNode *parent, const char *name, bool *present = nullptr) {
    xmlNode *node = onlyChild(parent, name, present);
    if (!node) return nil;
    NSMutableString *text = [NSMutableString string];
    for (xmlNode *part = node->children; part; part = part->next) {
        if (part->type != XML_TEXT_NODE && part->type != XML_CDATA_SECTION_NODE) return nil;
        if (!part->content) continue;
        NSString *fragment = [NSString stringWithUTF8String:reinterpret_cast<const char *>(part->content)];
        if (!fragment) return nil;
        [text appendString:fragment];
    }
    return text;
}

NSString *trimmed(NSString *value) {
    return [value stringByTrimmingCharactersInSet:NSCharacterSet.whitespaceAndNewlineCharacterSet];
}

template <typename Integer>
bool canonicalUnsigned(NSString *value) {
    if (!value.length || value.length > std::numeric_limits<Integer>::digits10 + 1) return false;
    const char *digits = value.UTF8String;
    if (!digits || (digits[0] == '0' && value.length > 1)) return false;
    const char *end = digits + [value lengthOfBytesUsingEncoding:NSUTF8StringEncoding];
    Integer number;
    auto result = std::from_chars(digits, end, number);
    return result.ec == std::errc{} && result.ptr == end;
}

NSString *preview(NSString *value, NSUInteger limit) {
    if (value.length <= limit) return value;
    if (CFStringIsSurrogateHighCharacter([value characterAtIndex:limit - 1])) --limit;
    return [value substringToIndex:limit];
}
using Document = std::unique_ptr<xmlDoc, decltype(&xmlFreeDoc)>;

Document parseCard(NSString *xml) {
    Document doc(nullptr, xmlFreeDoc);
    if ([xml containsString:@"<!DOCTYPE"] || [xml containsString:@"<!ENTITY"]) return doc;
    NSData *bytes = [xml dataUsingEncoding:NSUTF8StringEncoding];
    if (!bytes.length || bytes.length > 65536) return doc;
    doc.reset(xmlReadMemory(static_cast<const char *>(bytes.bytes), static_cast<int>(bytes.length), nullptr, "UTF-8",
                            XML_PARSE_NONET | XML_PARSE_NOERROR | XML_PARSE_NOWARNING));
    if (doc && (doc->intSubset || doc->extSubset)) doc.reset();
    return doc;
}

xmlNode *appCard(const Document &doc) {
    if (!doc) return nullptr;
    xmlNode *root = xmlDocGetRootElement(doc.get());
    return named(root, "msg") ? onlyChild(root, "appmsg") : named(root, "appmsg") ? root : nullptr;
}

// Wendi displays a quoted card's title and at most one earlier excerpt.
// Never copy attachment locations, URLs or opaque media XML to the event.
NSDictionary *visibleCard(NSString *xml, bool includeReference) {
    auto doc = parseCard(xml);
    xmlNode *card = appCard(doc);
    NSString *type = trimmed(plainField(card, "type"));
    // Released Wendi shows the new reply but no excerpt for these app cards.
    // Keep their subtype only when the incoming reply directly quotes the card.
    if (includeReference && type && [@[@"3", @"4", @"19", @"33", @"36", @"2000", @"2001"] containsObject:type])
        return @{@"type":type};
    NSString *title = trimmed(plainField(card, "title"));
    if (!type || ![@[@"5", @"6", @"57"] containsObject:type] || !title.length) return nil;
    NSMutableDictionary *result = [@{@"type":type, @"title":preview(title, 1600)} mutableCopy];
    if (!includeReference || ![type isEqual:@"57"] || title.length > 2000) return result;
    bool present;
    xmlNode *ref = onlyChild(card, "refermsg", &present);
    if (present && !ref) return nil;
    NSString *kind = trimmed(plainField(ref, "type"));
    NSMutableDictionary *excerpt = nil;
    if ([kind isEqual:@"1"]) {
        NSString *text = trimmed(plainField(ref, "content"));
        if (text.length) excerpt = [@{@"type":kind, @"text":preview(text,1600)} mutableCopy];
    } else if ([kind isEqual:@"49"]) {
        NSDictionary *child = visibleCard(plainField(ref, "content"), false);
        if (child) excerpt = [@{@"type":kind, @"card_type":child[@"type"], @"title":child[@"title"]} mutableCopy];
    }
    if (excerpt) {
        NSString *name = trimmed(plainField(ref, "displayname"));
        if (name.length) excerpt[@"author"] = preview(name, 80);
        result[@"reference"] = excerpt;
    }
    return result;
}

NSDictionary *visibleQuote(xmlNode *card) {
    xmlNode *reference = onlyChild(card, "refermsg");
    NSString *kind = trimmed(plainField(reference, "type"));
    NSString *idString = trimmed(plainField(reference, "svrid"));
    NSString *outer = plainField(card, "title");
    if (outer.length > 2000) outer = trimmed(outer);
    if (!canonicalUnsigned<uint64_t>(idString) || [idString isEqual:@"0"] ||
        outer.length > 2000 || !trimmed(outer).length) return nil;
    NSMutableDictionary *fields = [@{@"text":outer, @"server_id":idString} mutableCopy];
    if ([kind isEqual:@"1"]) {
        NSString *excerpt = plainField(reference, "content");
        if (!trimmed(excerpt).length) return nil;
        NSString *quoted = preview(excerpt, 1600);
        if (!trimmed(quoted).length) quoted = preview(trimmed(excerpt), 1600);
        fields[@"quoted_text"] = quoted;
        fields[@"quoted_text_complete"] = @(excerpt.length <= 1600);
    } else if ([kind isEqual:@"49"]) {
        NSDictionary *nested = visibleCard(plainField(reference, "content"), true);
        if (!nested) return nil;
        fields[@"quoted_type"] = kind;
        fields[@"quoted_card"] = nested;
    } else if (canonicalUnsigned<uint32_t>(kind)) {
        // Windows keeps the new speech and the numeric type for opaque quoted content.
        fields[@"quoted_type"] = kind;
    } else {
        return nil;
    }
    bool hasChatUser;
    NSString *author = trimmed(plainField(reference, "chatusr", &hasChatUser));
    // A missing or explicitly empty field allows the alternate author field.
    // A duplicate or structured field is ambiguous even if fromusr looks valid.
    if (!hasChatUser || (author && !author.length)) author = trimmed(plainField(reference, "fromusr"));
    if (author.length && author.length <= 127) {
        NSCharacterSet *allowed = [NSCharacterSet characterSetWithCharactersInString:
            @"abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_.-"];
        if ([author rangeOfCharacterFromSet:allowed.invertedSet].location == NSNotFound) fields[@"author_id"] = author;
    }
    NSString *name = trimmed(plainField(reference, "displayname"));
    if (name.length) fields[@"author"] = preview(name, 80);
    return fields;
}
}

NSString *wealMentionSource(NSString *xml) {
    if (![xml isKindOfClass:NSString.class] || !xml.length || xml.length > 32768) return nil;
    auto doc = parseCard(xml);
    xmlNode *root = doc ? xmlDocGetRootElement(doc.get()) : nullptr;
    if (!named(root, "msgsource")) return nil;
    NSString *list = plainField(root, "atuserlist");
    if (!list.length) return nil;
    NSMutableOrderedSet<NSString *> *accounts = [NSMutableOrderedSet new];
    NSArray *items = [list componentsSeparatedByString:@","];
    if (items.count > 512) return nil;
    for (NSString *item in items) {
        NSString *account = trimmed(item);
        if (!account.length) continue;
        if (!weal::person(weal::identifierBytes(account))) return nil;
        [accounts addObject:account];
    }
    if (!accounts.count) return nil;
    // The identifier alphabet contains no XML metacharacters.
    return [NSString stringWithFormat:@"<msgsource><atuserlist>%@</atuserlist></msgsource>",
        [accounts.array componentsJoinedByString:@","]];
}

NSDictionary *wealVisibleCardSegment(NSString *xml, NSString *messageId) {
    auto doc = parseCard(xml);
    xmlNode *card = appCard(doc);
    NSString *type = trimmed(plainField(card, "type"));
    if ([type isEqual:@"6"]) {
        NSString *title = trimmed(plainField(card, "title"));
        bool hasReference;
        onlyChild(card, "refermsg", &hasReference);
        if (hasReference || !title.length || title.length > 2000 ||
            [title rangeOfString:@"[/\\\\:\\p{Cc}]" options:NSRegularExpressionSearch].location != NSNotFound) return nil;
        return @{@"type":@"weal_file_card", @"data":@{@"title":title}};
    }
    if ([type isEqual:@"5"]) {
        NSString *title = trimmed(plainField(card, "title"));
        bool hasDescription;
        NSString *description = trimmed(plainField(card, "des", &hasDescription));
        if (!title.length || title.length > 2000 || (hasDescription && !description)) return nil;
        NSUInteger limit = 600;
        if (description.length > limit && CFStringIsSurrogateHighCharacter([description characterAtIndex:limit - 1])) ++limit;
        return @{@"type":@"weal_link_card", @"data":@{@"title":title, @"description":preview(description, limit) ?: @""}};
    }
    if (![type isEqual:@"57"]) return nil;
    NSDictionary *quote = visibleQuote(card);
    if (!quote || [messageId isEqual:quote[@"server_id"]]) return nil;
    return @{@"type":quote[@"quoted_type"] ? @"weal_card_quote" : @"weal_text_quote", @"data":quote};
}

NSString *wealVisibleHistoryCardText(NSString *xml, NSString *messageId) {
    NSDictionary *fields = wealVisibleCardSegment(xml, messageId)[@"data"];
    NSString *main = fields[@"text"] ?: fields[@"title"];
    if (!trimmed(main).length || [main containsString:@"<"]) return nil;
    NSString *excerpt = fields[@"quoted_text"] ?: fields[@"quoted_card"][@"title"];
    if (!trimmed(excerpt).length || [excerpt containsString:@"<"]) return main;
    NSString *name = fields[@"author"];
    if (!name.length || [name containsString:@"<"]) return [NSString stringWithFormat:@"%@\n%@", main, excerpt];
    return [NSString stringWithFormat:@"%@\n%@：%@", main, name, excerpt];
}
