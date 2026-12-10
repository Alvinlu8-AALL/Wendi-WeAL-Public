// Offline controls and a windowless AppKit application. The system AX client
// is only given getpid(), never the PID of another application.
#define WEAL_SELECTION_TEST 1
#import "mac-selected-message.m"

@interface MarkerElement : NSAccessibilityElement
@end
@implementation MarkerElement
- (BOOL)isAccessibilitySelectorAllowed:(SEL)selector {
    if (selector == @selector(setAccessibilityValue:)) return NO;
    return [super isAccessibilitySelectorAllowed:selector];
}
- (NSString *)accessibilityStringForRange:(NSRange)range {
    NSString *text = self.accessibilityValue;
    return NSMaxRange(range) <= text.length ? [text substringWithRange:range] : nil;
}
@end

@interface MarkerApp : NSApplication
@property (strong) NSAccessibilityElement *row;
@property (strong) MarkerElement *leaf;
@property (copy) NSString *fixtureAccount;
@end
@implementation MarkerApp
- (id)accessibilityFocusedUIElement { return self.leaf; }
- (NSString *)accessibilityIdentifier { return self.fixtureAccount; }
@end

static MarkerElement *makeLeaf(NSDictionary *fixture, NSAccessibilityElement *row) {
    NSDictionary *event = fixture[@"original"];
    NSString *body = event[@"message"][0][@"data"][@"text"];
    if ([event[@"message_type"] isEqual:@"group"]) {
        NSString *prefix = [event[@"sender_wxid"] stringByAppendingString:@":\n"];
        if (![body hasPrefix:prefix]) return nil;
        body = [body substringFromIndex:prefix.length];
    }
    MarkerElement *leaf = [[MarkerElement alloc] init];
    leaf.accessibilityParent = row;
    leaf.accessibilityRole = NSAccessibilityStaticTextRole;
    leaf.accessibilityValue = body;
    leaf.accessibilityNumberOfCharacters = body.length;
    leaf.accessibilitySelectedTextRange = NSMakeRange(0, body.length);
    // AppKit receives the UI model's original ID or a deliberately unrelated UI identifier.
    row.accessibilityIdentifier = fixture[@"row_identifier"] ?: event[@"message_id"];
    leaf.accessibilityIdentifier = fixture[@"text_identifier"];
    row.accessibilityChildren = @[leaf];
    return leaf;
}

static NSDictionary *exercise(NSDictionary *fixture) {
    NSString *marker = fixture[@"marker"];
    BOOL shapeOnly = [fixture[@"shape_only"] boolValue];
    if (!(shapeOnly ? wealSelectionTextValid(marker) : markerValid(marker))) return status(@"invalid_marker");
    NSString *reference = shapeOnly ? nil : referenceID(fixture, marker);
    if (!reference && !shapeOnly) return status(@"invalid_reference");
    NSAccessibilityElement *row = [NSAccessibilityElement accessibilityElementWithRole:NSAccessibilityRowRole
        frame:NSZeroRect label:nil parent:nil];
    MarkerElement *leaf = makeLeaf(fixture, row);
    if (!leaf) return status(@"invalid_fixture");
    NSString *change = fixture[@"change"];
    if ([change isEqual:@"editor"]) leaf.accessibilityRole = NSAccessibilityTextAreaRole;
    if ([change isEqual:@"list"]) row.accessibilityRole = NSAccessibilityListRole;
    if ([change isEqual:@"partial"]) leaf.accessibilitySelectedTextRange = NSMakeRange(1, leaf.accessibilityNumberOfCharacters - 1);
    __block unsigned textReads = 0, idReads = 0;
    NSDictionary *result = inspect(marker, reference, ^id{
        return [change isEqual:@"focus"] && textReads ? nil : leaf;
    }, ^BOOL(id v) {
        return !(v == row && [change isEqual:@"foreign_parent"]);
    }, ^id(NSAccessibilityElement *v, CFStringRef key) {
        if (CFEqual(key, kAXParentAttribute)) {
            if ([change isEqual:@"parent"] && textReads) return nil;
            return v.accessibilityParent;
        }
        if (CFEqual(key, kAXRoleAttribute)) return v.accessibilityRole;
        if (CFEqual(key, kAXNumberOfCharactersAttribute)) return @(v.accessibilityNumberOfCharacters);
        if (CFEqual(key, kAXSelectedTextRangeAttribute)) {
            NSRange range = v.accessibilitySelectedTextRange;
            CFRange selected = CFRangeMake(range.location, range.length);
            return CFBridgingRelease(AXValueCreate(kAXValueCFRangeType, &selected));
        }
        if (CFEqual(key, kAXIdentifierAttribute)) {
            ++idReads;
            if ([change isEqual:@"recycled_id"] && v == row && textReads == 2)
                v.accessibilityIdentifier = @"1";
            return v.accessibilityIdentifier;
        }
        abort();
    }, ^BOOL(id v) {
        return v == leaf && ![change isEqual:@"unconfirmed_readonly"];
    }, ^id(NSAccessibilityElement *v, id rangeValue) {
        ++textReads;
        if ([change isEqual:@"recycled_text"] && textReads == 2) v.accessibilityValue = @"WEAL-CHECK-000000000000";
        CFRange range;
        if (!AXValueGetValue((__bridge AXValueRef)rangeValue, kAXValueCFRangeType, &range)) abort();
        return [v accessibilityStringForRange:NSMakeRange(range.location, range.length)];
    });
    NSMutableDictionary *counts = [result mutableCopy];
    counts[@"text_reads"] = @(textReads);
    counts[@"id_reads"] = @(idReads);
    return counts;
}

static void printResults(NSArray *out) {
    NSData *output = [NSJSONSerialization dataWithJSONObject:out options:0 error:NULL];
    fwrite(output.bytes, 1, output.length, stdout);
    fflush(stdout);
}

static id axValue(AXUIElementRef item, CFStringRef name) {
    CFTypeRef value = NULL;
    AXError rc = AXUIElementCopyAttributeValue(item, name, &value);
    id result = CFBridgingRelease(value);
    return rc == kAXErrorSuccess ? result : nil;
}

static void rowCreated(AXObserverRef observer, AXUIElementRef item, CFStringRef notice, void *context) {
    (void)observer;
    NSMutableDictionary *state = (__bridge NSMutableDictionary *)context;
    pid_t owner = 0;
    if (!CFEqual(notice, kAXCreatedNotification) || AXUIElementGetPid(item, &owner) || owner != getpid()) return;
    id parent = axValue(item, kAXParentAttribute);
    id chat = parent && CFGetTypeID((__bridge CFTypeRef)parent) == AXUIElementGetTypeID() ?
        axValue((__bridge AXUIElementRef)parent, kAXIdentifierAttribute) : nil;
    id account = nil, identifier = nil;
    if (state[@"capture_account"]) {
        id root = CFBridgingRelease(AXUIElementCreateApplication(getpid()));
        account = axValue((__bridge AXUIElementRef)root, kAXIdentifierAttribute);
    }
    if (state[@"capture_account"] && ![account isEqual:state[@"capture_account"]]) {
        state[@"result"] = @"different_active_account";
    } else if (![axValue(item, kAXRoleAttribute) isEqual:NSAccessibilityRowRole] || ![chat isEqual:state[@"chat"]]) {
        state[@"result"] = @"outside_requested_chat";
    } else if (!decimalID(identifier = axValue(item, kAXIdentifierAttribute)) ||
               (state[@"reference"] && ![identifier isEqual:state[@"reference"]])) {
        state[@"result"] = @"different_original";
    } else {
        id children = axValue(item, kAXChildrenAttribute);
        if ([children isKindOfClass:NSArray.class] && [children count] == 1) {
            AXUIElementRef text = (__bridge AXUIElementRef)[children firstObject];
            if (CFGetTypeID(text) == AXUIElementGetTypeID() &&
                [axValue(text, kAXRoleAttribute) isEqual:NSAccessibilityStaticTextRole]) {
                state[@"body_reads"] = @1;
                id body = axValue(text, kAXValueAttribute);
                if ([body isEqual:state[@"marker"]]) {
                    state[@"result"] = @"original_received";
                    // This controlled private-chat model exposes a login on its own
                    // application and a conversation on the posting row's parent.
                    if (account) state[@"wire"] = @{
                        @"self_id":account, @"user_id":chat, @"sender":@{@"user_id":chat},
                        @"message_type":@"private", @"target_id":chat, @"from_wxid":chat, @"to_wxid":account,
                        @"sender_wxid":chat, @"message_id":identifier, @"time":@((long long)NSDate.date.timeIntervalSince1970),
                        @"message":@[@{@"type":@"text", @"data":@{@"text":body}}]};
                }
            }
        }
    }
    CFRunLoopStop(CFRunLoopGetCurrent());
}

static NSDictionary *backgroundEvent(MarkerApp *app, NSDictionary *fixture, NSString *reference) {
    if (fixture[@"model_account"] && (!person(fixture[@"model_account"]) || !person(fixture[@"scope"][@"chat"]) ||
        [fixture[@"scope"][@"chat"] isEqual:fixture[@"model_account"]])) return status(@"invalid_private_fixture");
    // Keep the focused fixture editor in chat A throughout posting and delivery.
    // The row is posted off-screen from a different synthetic conversation.
    dispatch_sync(dispatch_get_main_queue(), ^{
        app.fixtureAccount = fixture[@"model_account"];
        app.leaf = [[MarkerElement alloc] init];
        app.leaf.accessibilityRole = NSAccessibilityTextAreaRole;
        app.leaf.accessibilityIdentifier = @"fixture-draft-a";
        app.leaf.accessibilityValue = @"unsent draft";
        app.row = [NSAccessibilityElement accessibilityElementWithRole:NSAccessibilityListRole
            frame:NSZeroRect label:nil parent:app];
        app.row.accessibilityIdentifier = fixture[@"posted_chat"] ?: fixture[@"scope"][@"chat"];
    });
    id root = CFBridgingRelease(AXUIElementCreateApplication(getpid()));
    AXUIElementRef ownApp = (__bridge AXUIElementRef)root;
    id focus = axValue(ownApp, kAXFocusedUIElementAttribute);
    NSMutableDictionary *state = [@{@"chat": fixture[@"scope"][@"chat"],
                                     @"marker": fixture[@"marker"], @"body_reads": @0} mutableCopy];
    if (reference) state[@"reference"] = reference;
    if (fixture[@"model_account"]) state[@"capture_account"] = fixture[@"scope"][@"account"];
    AXObserverRef observer = NULL;
    AXError rc = AXObserverCreate(getpid(), rowCreated, &observer);
    if (rc != kAXErrorSuccess) return status(@"observer_unavailable");
    rc = AXObserverAddNotification(observer, ownApp, kAXCreatedNotification, (__bridge void *)state);
    if (rc == kAXErrorSuccess) {
        CFRunLoopSourceRef source = AXObserverGetRunLoopSource(observer);
        CFRunLoopAddSource(CFRunLoopGetCurrent(), source, kCFRunLoopDefaultMode);
        dispatch_async(dispatch_get_main_queue(), ^{
            NSAccessibilityElement *row = [NSAccessibilityElement accessibilityElementWithRole:NSAccessibilityRowRole
                frame:NSZeroRect label:nil parent:app.row];
            MarkerElement *leaf = makeLeaf(fixture, row);
            if (!leaf) abort();
            app.row.accessibilityChildren = @[row];
            NSAccessibilityPostNotification(row, NSAccessibilityCreatedNotification);
        });
        CFRunLoopRunInMode(kCFRunLoopDefaultMode, 3, false);
        AXObserverRemoveNotification(observer, ownApp, kAXCreatedNotification);
        CFRunLoopRemoveSource(CFRunLoopGetCurrent(), source, kCFRunLoopDefaultMode);
    }
    CFRelease(observer);
    id after = axValue(ownApp, kAXFocusedUIElementAttribute);
    BOOL keptDraft = focus && [focus isEqual:after] &&
        [axValue((__bridge AXUIElementRef)after, kAXIdentifierAttribute) isEqual:@"fixture-draft-a"] &&
        [axValue((__bridge AXUIElementRef)after, kAXValueAttribute) isEqual:@"unsent draft"];
    NSMutableDictionary *result = [@{@"state": state[@"result"] ?: @"no_matching_event",
        @"body_reads": state[@"body_reads"], @"draft_and_focus_preserved": @(keptDraft)} mutableCopy];
    if (keptDraft && state[@"wire"]) result[@"wire"] = state[@"wire"];
    return result;
}

int main(int argc, const char **argv) {
    @autoreleasepool {
        NSData *input = [NSFileHandle.fileHandleWithStandardInput readDataToEndOfFile];
        id fixtures = [NSJSONSerialization JSONObjectWithData:input options:0 error:NULL];
        if (![fixtures isKindOfClass:NSArray.class]) return 2;
        BOOL background = argc == 2 && strcmp(argv[1], "--background") == 0;
        if (background || (argc == 2 && strcmp(argv[1], "--system") == 0)) {
            MarkerApp *app = (MarkerApp *)[MarkerApp sharedApplication];
            [app setActivationPolicy:NSApplicationActivationPolicyProhibited];
            [app finishLaunching];
            dispatch_async(dispatch_get_global_queue(QOS_CLASS_DEFAULT, 0), ^{
                NSMutableArray *results = [NSMutableArray array];
                for (NSDictionary *fixture in fixtures) {
                    NSString *marker = fixture[@"marker"], *reference = referenceID(fixture, marker);
                    BOOL shapeOnly = [fixture[@"shape_only"] boolValue];
                    if (shapeOnly ? !wealSelectionTextValid(marker) : (!markerValid(marker) || !reference)) exit(2);
                    if (background) {
                        [results addObject:backgroundEvent(app, fixture, reference)];
                        continue;
                    }
                    dispatch_sync(dispatch_get_main_queue(), ^{
                        app.row = [NSAccessibilityElement accessibilityElementWithRole:NSAccessibilityRowRole
                            frame:NSZeroRect label:nil parent:app];
                        app.leaf = makeLeaf(fixture, app.row);
                    });
                    [results addObject:inspectApp(getpid(), ^BOOL{ return YES; }, marker, reference)];
                }
                printResults(results);
                exit(0);
            });
            CFRunLoopRun();
            return 1;
        }
        if (argc != 1) return 2;
        NSMutableArray *out = [NSMutableArray array];
        for (NSDictionary *fixture in fixtures) [out addObject:exercise(fixture)];
        printResults(out);
    }
}
