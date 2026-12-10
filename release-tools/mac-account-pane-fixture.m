// Link with weal-account-pane.m, omitting desktop-target.m. The only AX target is this process.
#import <AppKit/AppKit.h>
#import <ApplicationServices/ApplicationServices.h>
#import "desktop-target.h"
#import "weal-account-pane.h"
#include <unistd.h>

@implementation WEALDesktopTarget
+ (instancetype)runningTargetWithError:(NSString **)reason { (void)reason; return [self new]; }
- (pid_t)pid { return getpid(); }
- (NSDictionary *)instance { return @{@"pid":@(getpid()), @"started_us":@1}; }
- (BOOL)isCurrent { return YES; }
- (BOOL)isSameProcess { return YES; }
- (BOOL)matchesApplication:(NSRunningApplication *)app { (void)app; return NO; }
@end

@interface AccountApp : NSApplication
@property (strong) NSAccessibilityElement *pane;
@end
@implementation AccountApp
- (id)accessibilityFocusedWindow { return self.pane; }
@end

static NSAccessibilityElement *element(id parent, NSString *role, NSString *title) {
    NSAccessibilityElement *item = [NSAccessibilityElement accessibilityElementWithRole:role frame:NSZeroRect label:nil parent:parent];
    item.accessibilityTitle = title;
    return item;
}

int main(void) {
    @autoreleasepool {
        AccountApp *app = (AccountApp *)[AccountApp sharedApplication];
        [app setActivationPolicy:NSApplicationActivationPolicyProhibited];
        if (app.activationPolicy != NSApplicationActivationPolicyProhibited) return 2;
        [app finishLaunching];
        if (!AXIsProcessTrusted()) { puts("fixture lacks existing AX access"); return 77; }
        NSAccessibilityElement *window = element(app, NSAccessibilityWindowRole, @"Settings");
        NSAccessibilityElement *field = element(window, NSAccessibilityStaticTextRole, @"fixture-one");
        window.accessibilityChildren = @[element(window, NSAccessibilityStaticTextRole, @"Account"),
            element(window, NSAccessibilityButtonRole, nil), element(window, NSAccessibilityStaticTextRole, @"Nickname"),
            field, element(window, NSAccessibilityButtonRole, @"Log Out")];
        app.pane = window;
        dispatch_async(dispatch_get_global_queue(QOS_CLASS_DEFAULT, 0), ^{
            NSDictionary *instance = [WEALDesktopTarget runningTargetWithError:NULL].instance;
            if (![wealReadAccountPane(instance)[@"display_wechat_id"] isEqual:@"fixture-one"]) exit(3);
            dispatch_sync(dispatch_get_main_queue(), ^{ field.accessibilityTitle = @"fixture-two"; });
            if (![wealReadAccountPane(instance)[@"display_wechat_id"] isEqual:@"fixture-two"]) exit(4);
            if (wealReadAccountPane(@{@"pid":@(getpid()), @"started_us":@2})) exit(5);
            dispatch_sync(dispatch_get_main_queue(), ^{ window.accessibilityTitle = @"Fixture chat"; });
            if (wealReadAccountPane(instance)) exit(6);
            dispatch_sync(dispatch_get_main_queue(), ^{ app.pane = nil; });
            if (wealReadAccountPane(instance)) exit(7);
            puts("5 synthetic account-pane checks passed");
            exit(0);
        });
        [app run];
        return 1;
    }
}
