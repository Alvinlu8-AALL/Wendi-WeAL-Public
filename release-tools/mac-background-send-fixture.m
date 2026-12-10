// A windowless, self-targeting AppKit fixture. Its recipients are in-memory lists.
#import <AppKit/AppKit.h>
#import <ApplicationServices/ApplicationServices.h>

@interface MockButton : NSAccessibilityElement
@property (copy) void (^onPress)(void);
@end
@implementation MockButton
- (BOOL)accessibilityPerformPress { self.onPress(); return YES; }
@end

@interface MockEditor : NSAccessibilityElement
@end
@implementation MockEditor
- (BOOL)isAccessibilitySelectorAllowed:(SEL)selector {
    if (selector == @selector(setAccessibilityValue:)) return YES;
    return [super isAccessibilitySelectorAllowed:selector];
}
@end

@interface MockApp : NSApplication
@property (copy) NSString *login;
@property (strong) NSArray *fixtureChats;
@property (strong) MockEditor *draft;
@property (strong) NSMutableArray *deliveryLog;
@end
@implementation MockApp
- (NSString *)accessibilityIdentifier { return self.login; }
- (NSArray *)accessibilityChildren { return self.fixtureChats; }
- (id)accessibilityFocusedUIElement { return self.draft; }
- (void)resetFixture {
    self.login = @"fixture-first-login";
    self.deliveryLog = [NSMutableArray array];
    NSMutableArray *chats = [NSMutableArray array];
    for (NSString *chatID in @[@"fixture-A", @"fixture-B", @"fixture-group"]) {
        NSAccessibilityElement *chat = [NSAccessibilityElement accessibilityElementWithRole:NSAccessibilityGroupRole
            frame:NSZeroRect label:nil parent:self];
        chat.accessibilityIdentifier = chatID;
        MockEditor *editor = [MockEditor new];
        editor.accessibilityRole = NSAccessibilityTextAreaRole;
        editor.accessibilityParent = chat;
        editor.accessibilityValue = [chatID isEqual:@"fixture-A"] ? @"ongoing draft" : @"";
        MockButton *button = [MockButton new];
        button.accessibilityRole = NSAccessibilityButtonRole;
        button.accessibilityLabel = @"Fixture submit";
        button.accessibilityParent = chat;
        __weak MockApp *app = self;
        button.onPress = ^{
            // Model a normal UI button: the app chooses its login at the instant of submission.
            [app.deliveryLog addObject:@{@"account":app.login, @"chat":chatID, @"text":editor.accessibilityValue}];
            editor.accessibilityValue = @"";
        };
        chat.accessibilityChildren = @[editor,button];
        [chats addObject:chat];
        if ([chatID isEqual:@"fixture-A"]) self.draft = editor;
    }
    self.fixtureChats = chats;
}
@end

static id attribute(id element, CFStringRef name) {
    CFTypeRef value = NULL;
    if (!element || AXUIElementCopyAttributeValue((__bridge AXUIElementRef)element, name, &value)) return nil;
    return CFBridgingRelease(value);
}

static NSDictionary *exercise(MockApp *app, NSString *target, BOOL initiallyWrong, BOOL switchBeforePress) {
    dispatch_sync(dispatch_get_main_queue(), ^{
        [app resetFixture];
        if (initiallyWrong) app.login = @"fixture-second-login";
    });
    id root = CFBridgingRelease(AXUIElementCreateApplication(getpid()));
    id focus = attribute(root, kAXFocusedUIElementAttribute);
    NSString *outcome = @"unavailable";
    if (![attribute(root, kAXIdentifierAttribute) isEqual:@"fixture-first-login"]) {
        outcome = @"different_login";
    } else {
        for (id chat in attribute(root, kAXChildrenAttribute)) {
            if (![attribute(chat, kAXIdentifierAttribute) isEqual:target]) continue;
            id editor = nil, button = nil;
            for (id child in attribute(chat, kAXChildrenAttribute)) {
                id role = attribute(child,kAXRoleAttribute);
                if ([role isEqual:NSAccessibilityTextAreaRole]) editor = child;
                if ([role isEqual:NSAccessibilityButtonRole]) button = child;
            }
            if (!editor || !button || AXUIElementSetAttributeValue((__bridge AXUIElementRef)editor,
                    kAXValueAttribute, CFSTR("fixture reply")) != kAXErrorSuccess) break;
            if (![attribute(root,kAXIdentifierAttribute) isEqual:@"fixture-first-login"]) break;
            if (switchBeforePress) dispatch_sync(dispatch_get_main_queue(), ^{ app.login = @"fixture-second-login"; });
            if (AXUIElementPerformAction((__bridge AXUIElementRef)button, kAXPressAction) == kAXErrorSuccess)
                outcome = @"pressed";
            break;
        }
    }
    id after = attribute(root, kAXFocusedUIElementAttribute);
    BOOL kept = focus && [focus isEqual:after] && [attribute(after,kAXValueAttribute) isEqual:@"ongoing draft"];
    __block NSArray *delivered;
    dispatch_sync(dispatch_get_main_queue(), ^{ delivered = [app.deliveryLog copy]; });
    return @{@"outcome":outcome, @"deliveries":delivered, @"draft_and_focus_preserved":@(kept)};
}

int main(void) {
    @autoreleasepool {
        MockApp *app = (MockApp *)[MockApp sharedApplication];
        [app setActivationPolicy:NSApplicationActivationPolicyProhibited];
        [app finishLaunching];
        [NSTimer scheduledTimerWithTimeInterval:30 repeats:NO block:^(NSTimer *timer) { exit(2); }];
        dispatch_async(dispatch_get_global_queue(QOS_CLASS_DEFAULT,0), ^{
            NSArray *rows = @[exercise(app,@"fixture-B",NO,NO), exercise(app,@"fixture-group",NO,NO),
                              exercise(app,@"fixture-B",YES,NO), exercise(app,@"fixture-group",NO,YES)];
            NSData *json = [NSJSONSerialization dataWithJSONObject:rows options:0 error:NULL];
            fwrite(json.bytes,1,json.length,stdout);
            fflush(stdout);
            exit(0);
        });
        [app run];
    }
    return 1;
}
