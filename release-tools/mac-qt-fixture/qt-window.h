#pragma once
#import <AppKit/AppKit.h>
#import <ApplicationServices/ApplicationServices.h>

static AXUIElementRef ax(id x) { return (__bridge AXUIElementRef)x; }
static id readAttribute(id x, CFStringRef key) {
    CFTypeRef out = NULL;
    if (!x || AXUIElementCopyAttributeValue(ax(x), key, &out) != kAXErrorSuccess) return nil;
    return CFBridgingRelease(out);
}
static NSArray *arrayAttribute(id x, CFStringRef key) {
    id value = readAttribute(x, key);
    return [value isKindOfClass:NSArray.class] ? value : @[];
}
static NSDictionary *strings(id element) {
    NSMutableDictionary *fields = [NSMutableDictionary dictionary];
    CFArrayRef keys = NULL;
    if (AXUIElementCopyAttributeNames(ax(element), &keys) != kAXErrorSuccess) return fields;
    // Scalar accessibility attributes are the data a reader could actually see.
    // Do not query contents of unrelated objects, menus, or the global clipboard.
    for (NSString *key in CFBridgingRelease(keys)) {
        if (![key hasPrefix:@"AX"] || [@[@"AXChildren", @"AXParent", @"AXWindow", @"AXTopLevelUIElement",
            @"AXSharedFocusElements", @"AXLinkedUIElements", @"AXContents", @"AXRows", @"AXColumns",
            @"AXVisibleRows", @"AXSelectedChildren", @"AXVisibleChildren"] containsObject:key]) continue;
        id value = readAttribute(element, (__bridge CFStringRef)key);
        if ([value isKindOfClass:NSAttributedString.class]) value = [value string];
        if ([value isKindOfClass:NSString.class] && [value length] > 0 && [value length] <= 512) fields[key] = value;
    }
    return fields;
}
static NSArray *elementsInWindow(id window, pid_t owner) {
    if (!window) return @[];
    NSMutableArray *nodes = [NSMutableArray arrayWithObject:window];
    NSMutableSet *seen = [NSMutableSet setWithObject:window];
    for (NSUInteger i=0; i<nodes.count && nodes.count<256; i++) {
        CFStringRef keys[] = {kAXChildrenAttribute, kAXRowsAttribute, CFSTR("AXContents")};
        for (unsigned k=0; k<3; k++) {
            CFStringRef key=keys[k];
            for (id child in arrayAttribute(nodes[i],key)) {
                pid_t pid = -1;
                if (CFGetTypeID((__bridge CFTypeRef)child) != AXUIElementGetTypeID() ||
                    AXUIElementGetPid(ax(child),&pid)!=0 || pid!=owner || [seen containsObject:child]) continue;
                [seen addObject:child]; [nodes addObject:child];
                if (nodes.count >= 256) break;
            }
        }
    }
    return nodes;
}
