// One-shot selection check. WeAL calls the bounded existing-text mode only on
// an explicit user action. Independent reference comparisons are developer-only.
#import <AppKit/AppKit.h>
#import <ApplicationServices/ApplicationServices.h>
#import <Security/Security.h>
#import "mac-package/weal-selected-text.h"
#include <string.h>

static NSDictionary *status(NSString *state) { return @{@"state": state}; }
static BOOL matches(id value, NSString *pattern, NSUInteger cap) {
    return [value isKindOfClass:NSString.class] && [value length] > 0 && [value length] <= cap &&
        [value rangeOfString:pattern options:NSRegularExpressionSearch].length == [value length];
}
static BOOL markerValid(id value) { return matches(value, @"WEAL-CHECK-[0-9A-F]{12}", 23); }
BOOL wealSelectionTextValid(NSString *value) {
    return [value isKindOfClass:NSString.class] && value.length > 0 && value.length <= 80 &&
        [value rangeOfCharacterFromSet:NSCharacterSet.controlCharacterSet].location == NSNotFound &&
        [value stringByTrimmingCharactersInSet:NSCharacterSet.whitespaceAndNewlineCharacterSet].length > 0;
}
static BOOL person(id value) { return matches(value, @"[A-Za-z0-9_.-]{1,127}", 127); }
static BOOL decimalID(id value) {
    if (!matches(value, @"[1-9][0-9]{0,19}", 20)) return NO;
    return [value length] < 20 || [value compare:@"18446744073709551615" options:NSLiteralSearch] != NSOrderedDescending;
}
static NSDictionary *dict(id v) { return [v isKindOfClass:NSDictionary.class] ? v : nil; }

// The operator supplies the planned scope separately from the native quote event.
// This establishes consistency between inputs. It cannot establish who produced them.
static NSString *referenceID(id packet, NSString *marker) {
    NSDictionary *scope = dict(dict(packet)[@"scope"]), *event = dict(dict(packet)[@"quote_event"]);
    NSString *account = scope[@"account"], *chat = scope[@"chat"], *author = scope[@"author"];
    BOOL group = matches(chat, @"[A-Za-z0-9_.-]{1,118}@chatroom", 127);
    if (!person(account) || !person(author) || !(group || person(chat)) || [account isEqual:chat] ||
        (!group && ![author isEqual:chat] && ![author isEqual:account])) return nil;
    id sender = event[@"sender_wxid"];
    if (![event[@"self_id"] isEqual:account] || ![event[@"to_wxid"] isEqual:account] ||
        ![event[@"target_id"] isEqual:chat] || ![event[@"from_wxid"] isEqual:chat] ||
        ![event[@"message_type"] isEqual:(group ? @"group" : @"private")] ||
        (group ? ![event[@"group_id"] isEqual:chat] : event[@"group_id"] != nil) ||
        !person(sender) || [sender isEqual:account] || (!group && ![sender isEqual:chat]) ||
        ![event[@"user_id"] isEqual:sender] || ![dict(event[@"sender"])[@"user_id"] isEqual:sender] ||
        (event[@"is_self"] && ![event[@"is_self"] isEqual:@NO])) return nil;
    id segments = event[@"message"];
    if (![segments isKindOfClass:NSArray.class] || [segments count] != 1) return nil;
    NSDictionary *part = dict([segments firstObject]), *data = dict(part[@"data"]);
    id original = data[@"server_id"], outer = event[@"message_id"];
    if (![part[@"type"] isEqual:@"weal_text_quote"] || data[@"quoted_text_complete"] != (__bridge id)kCFBooleanTrue ||
        ![data[@"quoted_text"] isEqual:marker] ||
        ![data[@"author_id"] isEqual:author] || !decimalID(original) || !decimalID(outer) ||
        [original isEqual:outer]) return nil;
    return original;
}

typedef id (^Read)(id, CFStringRef);
typedef BOOL (^Check)(id);
typedef id (^Focus)(void);
typedef id (^RangeText)(id, id);

static BOOL wholeRange(id value, NSUInteger length) {
    CFRange range;
    return value && CFGetTypeID((__bridge CFTypeRef)value) == AXValueGetTypeID() &&
        AXValueGetValue((__bridge AXValueRef)value, kAXValueCFRangeType, &range) &&
        range.location == 0 && range.length == (CFIndex)length;
}
static NSString *comparison(id identifier, NSString *reference) {
    if (!identifier) return @"unavailable";
    if (!decimalID(identifier)) return @"non_decimal";
    if (!reference) return @"decimal_unverified";
    return [identifier isEqual:reference] ? @"matches_reference" : @"differs_from_reference";
}

static NSDictionary *inspect(NSString *marker, NSString *reference, Focus focus, Check owned,
                             Read read, Check readOnly, RangeText rangeText) {
    id leaf = focus();
    if (!leaf || !owned(leaf)) return status(@"no_owned_focus");
    id row = read(leaf, kAXParentAttribute);
    if (!row || !owned(row)) return status(@"no_owned_message_row");
    BOOL (^inRow)(void) = ^BOOL{
        id role = read(row, kAXRoleAttribute);
        return [leaf isEqual:focus()] && [read(leaf, kAXParentAttribute) isEqual:row] &&
            [read(leaf, kAXRoleAttribute) isEqual:@"AXStaticText"] && readOnly(leaf) &&
            ([role isEqual:@"AXRow"] || [role isEqual:@"AXCell"]);
    };
    BOOL (^hasMarker)(void) = ^BOOL{
        if (!inRow() || ![read(leaf, kAXNumberOfCharactersAttribute) isEqual:@(marker.length)]) return NO;
        id range = read(leaf, kAXSelectedTextRangeAttribute);
        return wholeRange(range, marker.length) && [leaf isEqual:focus()] && [rangeText(leaf, range) isEqual:marker];
    };
    if (!hasMarker()) return status(@"marker_not_isolated_in_read_only_row");
    if (!inRow()) return status(@"selection_changed");
    id leafID = read(leaf, kAXIdentifierAttribute), rowID = read(row, kAXIdentifierAttribute);
    if (!hasMarker()) return status(@"selection_changed");
    id leafAfter = read(leaf, kAXIdentifierAttribute), rowAfter = read(row, kAXIdentifierAttribute);
    if (!((leafID == leafAfter || [leafID isEqual:leafAfter]) &&
          (rowID == rowAfter || [rowID isEqual:rowAfter]) && inRow())) return status(@"selection_changed");
    return @{@"state": @"selected_marker_checked", @"text_element": comparison(leafID, reference),
             @"containing_row": comparison(rowID, reference)};
}

static NSDictionary *inspectApp(pid_t pid, BOOL (^stillTarget)(void), NSString *marker, NSString *reference) {
    id root = CFBridgingRelease(AXUIElementCreateApplication(pid));
    AXUIElementSetMessagingTimeout((__bridge AXUIElementRef)root, 0.4);
    Read read = ^id(id element, CFStringRef key) {
        CFTypeRef value = NULL;
        AXError rc = AXUIElementCopyAttributeValue((__bridge AXUIElementRef)element, key, &value);
        id result = CFBridgingRelease(value);
        return rc == kAXErrorSuccess ? result : nil;
    };
    return inspect(marker, reference, ^id{
        if (!stillTarget()) return nil;
        return read(root, kAXFocusedUIElementAttribute);
    }, ^BOOL(id element) {
        pid_t owner = 0;
        if (CFGetTypeID((__bridge CFTypeRef)element) != AXUIElementGetTypeID()) return NO;
        AXUIElementRef item = (__bridge AXUIElementRef)element;
        if (AXUIElementGetPid(item, &owner) != kAXErrorSuccess || owner != pid) return NO;
        AXUIElementSetMessagingTimeout(item, 0.4);
        return YES;
    }, read, ^BOOL(id element) {
        Boolean settable = true;
        return AXUIElementIsAttributeSettable((__bridge AXUIElementRef)element, kAXValueAttribute, &settable)
            == kAXErrorSuccess && !settable;
    }, ^id(id element, id range) {
        CFTypeRef value = NULL;
        AXError rc = AXUIElementCopyParameterizedAttributeValue((__bridge AXUIElementRef)element,
            kAXStringForRangeParameterizedAttribute, (__bridge CFTypeRef)range, &value);
        id result = CFBridgingRelease(value);
        return rc == kAXErrorSuccess ? result : nil;
    });
}

#ifndef WEAL_SELECTION_TEST
#import "mac-package/weal-desktop-instance.h"
static NSDictionary *selected(NSString *marker, NSString *reference) {
    if (!AXIsProcessTrusted()) return status(@"access_not_granted");
    NSRunningApplication *app = NSWorkspace.sharedWorkspace.frontmostApplication;
    if (![app.bundleIdentifier isEqual:@"com.tencent.xinWeChat"] || !wealProcessMatchesSignature(app.processIdentifier, WEAL_WECHAT_REQUIREMENT))
        return status(@"official_wechat_not_in_front");
    pid_t pid = app.processIdentifier;
    return inspectApp(pid, ^BOOL{
        return !app.terminated && NSWorkspace.sharedWorkspace.frontmostApplication.processIdentifier == pid;
    }, marker, reference);
}

NSDictionary *wealInspectSelectedText(NSString *text) {
    return wealSelectionTextValid(text) ? selected(text, nil) : status(@"invalid_text");
}

#ifndef WEAL_SELECTION_LIBRARY
int main(int argc, const char **argv) {
    @autoreleasepool {
        if (argc == 2 && strcmp(argv[1], "--availability") == 0) {
            puts(AXIsProcessTrusted() ? "{\"ax_trusted\":true}" : "{\"ax_trusted\":false}");
            return 0;
        }
        if (argc == 2 && strcmp(argv[1], "--selected-text") == 0) {
            // JSON string on stdin keeps user text out of process arguments and output.
            unsigned char input[1025];
            size_t n = fread(input, 1, sizeof(input), stdin);
            if (n == sizeof(input) || ferror(stdin)) return 2;
            id text = [NSJSONSerialization JSONObjectWithData:[NSData dataWithBytes:input length:n]
                options:NSJSONReadingFragmentsAllowed error:NULL];
            if (!wealSelectionTextValid(text)) return 2;
            NSData *out = [NSJSONSerialization dataWithJSONObject:wealInspectSelectedText(text) options:0 error:NULL];
            fwrite(out.bytes, 1, out.length, stdout);
            putchar('\n');
            return 0;
        }
        // No observer or permission prompt is installed by any mode.
        if (argc != 3 || (strcmp(argv[1], "--selected") && strcmp(argv[1], "--compare-selected"))) return 2;
        NSString *marker = [NSString stringWithUTF8String:argv[2]];
        if (!markerValid(marker)) return 2;
        NSString *reference = nil;
        if (strcmp(argv[1], "--compare-selected") == 0) {
            unsigned char input[65537];
            size_t n = fread(input, 1, sizeof(input), stdin);
            if (n == sizeof(input) || ferror(stdin)) return 2;
            NSData *bytes = [NSData dataWithBytes:input length:n];
            reference = referenceID([NSJSONSerialization JSONObjectWithData:bytes options:0 error:NULL], marker);
            if (!reference) return 2;
        }
        NSData *output = [NSJSONSerialization dataWithJSONObject:selected(marker, reference) options:0 error:NULL];
        fwrite(output.bytes, 1, output.length, stdout);
        putchar('\n');
    }
    return 0;
}
#endif
#endif
