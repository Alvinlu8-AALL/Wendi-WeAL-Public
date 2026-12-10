#import "weal-account-pane.h"
#import "desktop-target.h"
#import <ApplicationServices/ApplicationServices.h>

static id readValue(AXUIElementRef element, CFStringRef key) {
    CFTypeRef value = NULL;
    if (AXUIElementCopyAttributeValue(element, key, &value) != kAXErrorSuccess) return nil;
    return CFBridgingRelease(value);
}

static BOOL belongsTo(id object, pid_t pid) {
    if (!object || CFGetTypeID((__bridge CFTypeRef)object) != AXUIElementGetTypeID()) return NO;
    AXUIElementRef element = (__bridge AXUIElementRef)object;
    pid_t actual = 0;
    return AXUIElementGetPid(element, &actual) == kAXErrorSuccess && actual == pid &&
           AXUIElementSetMessagingTimeout(element, 0.15f) == kAXErrorSuccess;
}

// A static field may put its text in title, value or description. Reject
// conflicting strings and distinguish an inaccessible control from an empty one.
static NSString *fieldText(id object) {
    AXUIElementRef element = (__bridge AXUIElementRef)object;
    NSString *found = @"";
    const CFStringRef keys[] = {kAXTitleAttribute, kAXValueAttribute, kAXDescriptionAttribute};
    for (NSUInteger i = 0; i < sizeof(keys) / sizeof(keys[0]); ++i) {
        CFTypeRef raw = NULL;
        AXError status = AXUIElementCopyAttributeValue(element, keys[i], &raw);
        if (status == kAXErrorNoValue || status == kAXErrorAttributeUnsupported) continue;
        if (status != kAXErrorSuccess) return nil;
        id text = CFBridgingRelease(raw);
        if (![text isKindOfClass:NSString.class]) return nil;
        if (![text length]) continue;
        if ([text length] > 127 || (found.length && ![found isEqual:text])) return nil;
        found = text;
    }
    return found;
}

static id accountField(AXUIElementRef root, id window, pid_t pid, NSTimeInterval deadline) {
    if (NSProcessInfo.processInfo.systemUptime >= deadline ||
        ![window isEqual:readValue(root, kAXFocusedWindowAttribute)]) return nil;
    AXUIElementRef pane = (__bridge AXUIElementRef)window;
    if (![readValue(pane, kAXRoleAttribute) isEqual:@"AXWindow"]) return nil;
    NSString *title = readValue(pane, kAXTitleAttribute);
    if (!title || ![@[@"设置", @"設定", @"Settings", @"Preferences", @"偏好设置"] containsObject:title]) return nil;
    CFIndex count = 0;
    if (AXUIElementGetAttributeValueCount(pane, kAXChildrenAttribute, &count) != kAXErrorSuccess ||
        count < 5 || count > 96) return nil;
    CFArrayRef raw = NULL;
    if (AXUIElementCopyAttributeValues(pane, kAXChildrenAttribute, 0, count, &raw) != kAXErrorSuccess) return nil;
    NSArray *children = CFBridgingRelease(raw);
    if (children.count != (NSUInteger)count) return nil;
    NSMutableArray *roles = [NSMutableArray arrayWithCapacity:children.count];
    for (id child in children) {
        if (NSProcessInfo.processInfo.systemUptime >= deadline || !belongsTo(child, pid)) return nil;
        id role = readValue((__bridge AXUIElementRef)child, kAXRoleAttribute);
        if (![role isKindOfClass:NSString.class]) return nil;
        [roles addObject:role];
    }
    NSArray *shape = @[@"AXStaticText", @"AXButton", @"AXStaticText", @"AXStaticText", @"AXButton"];
    id field = nil;
    for (NSUInteger i = 0; i + shape.count <= children.count; ++i) {
        if (NSProcessInfo.processInfo.systemUptime >= deadline) return nil;
        if (![[roles subarrayWithRange:NSMakeRange(i, shape.count)] isEqual:shape]) continue;
        NSString *logout = fieldText(children[i + 4]);
        if (!logout || ![@[@"退出登录", @"登出", @"Log Out", @"Log out"] containsObject:logout]) continue;
        NSString *heading = fieldText(children[i]);
        if (!heading || ![@[@"账号", @"帳號", @"Account"] containsObject:heading] ||
            ![fieldText(children[i + 1]) isEqual:@""]) continue;
        if (field) return nil;
        field = children[i + 3]; // Deliberately skip the nickname at i + 2.
    }
    return field;
}

NSDictionary *wealReadAccountPane(NSDictionary *expectedInstance) {
    if (!AXIsProcessTrusted()) return nil;
    WEALDesktopTarget *target = [WEALDesktopTarget runningTargetWithError:NULL];
    if (!target || (expectedInstance && ![target.instance isEqual:expectedInstance])) return nil;
    id app = CFBridgingRelease(AXUIElementCreateApplication(target.pid));
    if (!belongsTo(app, target.pid)) return nil;
    AXUIElementRef root = (__bridge AXUIElementRef)app;
    id window = readValue(root, kAXFocusedWindowAttribute);
    if (!belongsTo(window, target.pid)) return nil;
    NSTimeInterval deadline = NSProcessInfo.processInfo.systemUptime + 3.0;
    id first = accountField(root, window, target.pid, deadline);
    NSString *wechatID = first ? fieldText(first) : nil;
    if (!wechatID.length || ![wechatID canBeConvertedToEncoding:NSASCIIStringEncoding]) return nil;
    id second = accountField(root, window, target.pid, deadline);
    if (![first isEqual:second] || ![wechatID isEqual:fieldText(second)] ||
        ![window isEqual:readValue(root, kAXFocusedWindowAttribute)] || ![target isCurrent]) return nil;
    return @{@"display_wechat_id":wechatID, @"desktop_instance":target.instance};
}

BOOL wealAccountPaneMatches(NSDictionary *instance, NSString *claimedID) {
    if (!instance || !claimedID.length || claimedID.length > 127) return NO;
    return [claimedID isEqual:wealReadAccountPane(instance)[@"display_wechat_id"]];
}
