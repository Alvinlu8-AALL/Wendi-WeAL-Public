#import "qt-window.h"
#import <unistd.h>

// Only self is addressable. The fixture never queries a system-wide UI element.
static id ownRoot(void) { return CFBridgingRelease(AXUIElementCreateApplication(getpid())); }
static id fixtureWindow(void) {
    for (id e in arrayAttribute(ownRoot(), kAXWindowsAttribute)) {
        id title = readAttribute(e, kAXTitleAttribute);
        if ([title isKindOfClass:NSString.class] && [title hasPrefix:@"WeAL Qt fixture"]) return e;
    }
    return nil;
}
static NSArray *elements(void) { return elementsInWindow(fixtureWindow(), getpid()); }
static char *jsonResult(id value) {
    NSData *j = [NSJSONSerialization dataWithJSONObject:value options:0 error:NULL];
    return strdup([[[NSString alloc] initWithData:j encoding:NSUTF8StringEncoding] UTF8String]);
}
void fixture_free(void *p) { free(p); }
int fixture_prohibit_activation(void) { return [NSApp setActivationPolicy:NSApplicationActivationPolicyProhibited]; }
int fixture_is_active(void) { return NSApp.active; }
int fixture_place_offscreen(void) {
    // This function is called on the GUI thread, before the fixture becomes opaque.
    CGFloat minX = 0;
    for (NSScreen *s in NSScreen.screens) minX = MIN(minX, NSMinX(s.frame));
    for (NSWindow *w in NSApp.windows) {
        if (![w.title hasPrefix:@"WeAL Qt fixture"]) continue;
        w.alphaValue=0;
        [w setFrameOrigin:NSMakePoint(minX - NSWidth(w.frame) - 200,0)];
        for (NSScreen *s in NSScreen.screens) if (NSIntersectsRect(w.frame,s.frame)) { w.ignoresMouseEvents=YES; return 2; }
        w.alphaValue=1;
        return 1;
    }
    return 0;
}
// Several Qt windows can be repositioned by AppKit when another opens.
int fixture_hide_windows(void) {
    NSUInteger count = 0;
    for (NSWindow *window in NSApp.windows) {
        if (![window.title hasPrefix:@"WeAL Qt fixture "]) continue;
        window.alphaValue = 0;
        window.ignoresMouseEvents = YES;
        if (window.alphaValue != 0 || !window.ignoresMouseEvents) return -1;
        count++;
    }
    return (int)count;
}
char *fixture_snapshot(void) {
    @autoreleasepool {
        NSMutableArray *out = [NSMutableArray array];
        for (id e in elements()) {
            NSMutableDictionary *desc = [strings(e) mutableCopy];
            CFArrayRef actions = NULL;
            if (AXUIElementCopyActionNames(ax(e),&actions)==0) desc[@"actions"] = CFBridgingRelease(actions);
            Boolean writable = false;
            if (AXUIElementIsAttributeSettable(ax(e),kAXValueAttribute,&writable)==0)
                desc[@"value_writable"] = @(writable);
            [out addObject:desc];
        }
        return jsonResult(out);
    }
}
static id savedButton, savedEditor;
int fixture_remember_controls(void) {
    @autoreleasepool {
        savedButton = nil; savedEditor = nil;
        for (id e in elements()) {
            NSDictionary *f = strings(e);
            if ([f[@"AXRole"] isEqual:@"AXButton"] && [f.allValues containsObject:@"Fixture send"]) savedButton=e;
            if (([f[@"AXRole"] isEqual:@"AXTextField"] || [f[@"AXRole"] isEqual:@"AXTextArea"]) &&
                [f.allValues containsObject:@"fixture unsent draft"]) savedEditor=e;
        }
        return (savedButton != nil ? 1 : 0) | (savedEditor != nil ? 2 : 0);
    }
}
int fixture_write_saved(void) {
    @autoreleasepool { return savedEditor ? (int)AXUIElementSetAttributeValue(ax(savedEditor),kAXValueAttribute,CFSTR("fixture background reply")) : -999; }
}
int fixture_press_saved(void) {
    @autoreleasepool { return savedButton ? (int)AXUIElementPerformAction(ax(savedButton),kAXPressAction) : -999; }
}
static void received(AXObserverRef observer, AXUIElementRef element, CFStringRef name, void *context) {
    NSMutableArray *events = (__bridge NSMutableArray *)context;
    if (events.count>=128) return;
    pid_t pid=-1;
    if (AXUIElementGetPid(element,&pid)!=0 || pid!=getpid()) return;
    [events addObject:@{@"notice":(__bridge NSString *)name,@"attributes":strings((__bridge id)element)}];
}
typedef void (*Mutation)(void);
char *fixture_observe(Mutation mutate) {
    @autoreleasepool {
        AXObserverRef observer = NULL; AXError code = AXObserverCreate(getpid(),received,&observer);
        if (code!=0) return jsonResult(@{@"create_error":@(code)});
        id root=ownRoot();
        NSMutableArray *events=[NSMutableArray array];
        NSMutableDictionary *registrations=[NSMutableDictionary dictionary];
        NSArray *names=@[(__bridge NSString *)kAXCreatedNotification,(__bridge NSString *)kAXValueChangedNotification,
                         (__bridge NSString *)kAXTitleChangedNotification,(__bridge NSString *)kAXRowCountChangedNotification,
                         (__bridge NSString *)kAXLayoutChangedNotification,(__bridge NSString *)kAXSelectedRowsChangedNotification];
        for (NSString *name in names)
            registrations[name]=@(AXObserverAddNotification(observer,ax(root),(__bridge CFStringRef)name,(__bridge void *)events));
        CFRunLoopSourceRef source=AXObserverGetRunLoopSource(observer);
        CFRunLoopAddSource(CFRunLoopGetCurrent(),source,kCFRunLoopDefaultMode);
        mutate();
        CFRunLoopRunInMode(kCFRunLoopDefaultMode,0.65,false);
        for (NSString *name in names)
            AXObserverRemoveNotification(observer,ax(root),(__bridge CFStringRef)name);
        CFRunLoopRemoveSource(CFRunLoopGetCurrent(),source,kCFRunLoopDefaultMode);
        CFRelease(observer);
        return jsonResult(@{@"registration":registrations,@"events":events});
    }
}
