// Accessibility operations run in WeAL's own process so macOS can authorize WeAL itself.
#import <AppKit/AppKit.h>
#import <ApplicationServices/ApplicationServices.h>
#import <node_api.h>
#import "weal-selected-text.h"
#import "weal-account-pane.h"
#import "weal-scripting.h"
#import "weal-desktop-instance.h"
#import <math.h>

static AXObserverRef observer;
static AXUIElementRef watched;
static pid_t watchedPID;
static unsigned registered;
static uint64_t changes;

static napi_value asJSON(napi_env env, NSDictionary *data) {
    NSData *json = [NSJSONSerialization dataWithJSONObject:data options:0 error:NULL];
    napi_value value;
    napi_create_string_utf8(env, json.bytes, json.length, &value);
    return value;
}

static NSRunningApplication *wechat(void) {
    return [NSRunningApplication runningApplicationsWithBundleIdentifier:@"com.tencent.xinWeChat"].firstObject;
}

static NSString *bundleVersion(NSBundle *bundle) {
    id release = [bundle objectForInfoDictionaryKey:@"WeChatBundleVersion"];
    if (![release isKindOfClass:NSString.class] || ![release length])
        release = [bundle objectForInfoDictionaryKey:@"CFBundleShortVersionString"];
    return [release isKindOfClass:NSString.class] ? release : @"";
}

// App presence and version are available without Accessibility permission.
static napi_value detect(napi_env env, napi_callback_info info) {
    @autoreleasepool {
        NSRunningApplication *app = wechat();
        NSURL *url = app.bundleURL ?: [NSWorkspace.sharedWorkspace URLForApplicationWithBundleIdentifier:@"com.tencent.xinWeChat"];
        NSBundle *bundle = url ? [NSBundle bundleWithURL:url] : nil;
        id build = [bundle objectForInfoDictionaryKey:@"CFBundleVersion"];
        return asJSON(env, @{@"installed": url ? @YES : @NO, @"running": app ? @YES : @NO,
            @"version": bundleVersion(bundle),
            @"build": [build isKindOfClass:NSString.class] ? build : @""});
    }
}

// Fixed signing requirement. This call neither opens a window nor requests Accessibility.
static napi_value verifyDesktopInstance(napi_env env, napi_callback_info info) {
    @autoreleasepool {
        size_t argc = 2;
        napi_value args[2], result;
        double pid, start;
        BOOL valid = napi_get_cb_info(env, info, &argc, args, NULL, NULL) == napi_ok && argc == 2 &&
            napi_get_value_double(env, args[0], &pid) == napi_ok && pid >= 2 && pid <= INT_MAX && floor(pid) == pid &&
            napi_get_value_double(env, args[1], &start) == napi_ok && start >= 1 && start <= 9007199254740991.0 &&
            floor(start) == start && wealProcessMatchesInstance((pid_t)pid, (uint64_t)start, WEAL_WECHAT_REQUIREMENT);
        napi_get_boolean(env, valid, &result);
        return result;
    }
}

// Internal worker input only. This path never enters the public status snapshot.
static napi_value locate(napi_env env, napi_callback_info info) {
    @autoreleasepool {
        NSURL *url=wechat().bundleURL ?: [NSWorkspace.sharedWorkspace URLForApplicationWithBundleIdentifier:@"com.tencent.xinWeChat"];
        return asJSON(env, url ? @{@"application":url.path} : @{});
    }
}

static void detach(void) {
    if (observer) {
        CFRunLoopRemoveSource(CFRunLoopGetMain(), AXObserverGetRunLoopSource(observer), kCFRunLoopCommonModes);
        CFRelease(observer);
    }
    if (watched) CFRelease(watched);
    observer = NULL; watched = NULL; watchedPID = 0; registered = 0; changes = 0;
}

static void changed(AXObserverRef source, AXUIElementRef element, CFStringRef notification, void *context) {
    if (source == observer && changes < 9007199254740991ULL) ++changes;
}

static NSDictionary *eventState(void) {
    if (observer && (wechat().processIdentifier != watchedPID || !AXIsProcessTrusted())) detach();
    return @{@"registered":@(registered), @"changes":@(changes), @"active":observer ? @YES : @NO};
}

static napi_value events(napi_env env, napi_callback_info info) {
    @autoreleasepool { return asJSON(env, eventState()); }
}

static napi_value start(napi_env env, napi_callback_info info) {
    @autoreleasepool {
        pid_t pid = wechat().processIdentifier;
        if (observer && watchedPID == pid) return asJSON(env,eventState());
        detach();
        if (pid > 0 && AXIsProcessTrusted() && AXObserverCreate(pid,changed,&observer)==kAXErrorSuccess) {
            watchedPID=pid;
            watched=AXUIElementCreateApplication(pid);
            AXUIElementSetMessagingTimeout(watched,0.2);
            const CFStringRef notices[]={kAXWindowCreatedNotification,kAXLayoutChangedNotification,
                                         kAXCreatedNotification,kAXValueChangedNotification};
            for (unsigned i=0;i<sizeof(notices)/sizeof(notices[0]);i++) {
                if (AXObserverAddNotification(observer,watched,notices[i],NULL)==kAXErrorSuccess) ++registered;
            }
            if (registered) CFRunLoopAddSource(CFRunLoopGetMain(),AXObserverGetRunLoopSource(observer),kCFRunLoopCommonModes);
            else detach();
        }
        return asJSON(env,eventState());
    }
}

static napi_value stop(napi_env env, napi_callback_info info) {
    detach(); return asJSON(env,eventState());
}

static id readAttribute(AXUIElementRef item, CFStringRef name, AXError *status) {
    CFTypeRef data=NULL;
    AXError error = AXUIElementCopyAttributeValue(item, name, &data);
    if (status) *status = error;
    if (error != kAXErrorSuccess) return nil;
    return CFBridgingRelease(data);
}

static id attribute(AXUIElementRef item, CFStringRef name) { return readAttribute(item, name, NULL); }

static void addWindow(NSMutableArray *windows, id value, BOOL checkRole) {
    if (!value) return;
    CFTypeRef candidate = (__bridge CFTypeRef)value;
    if (CFGetTypeID(candidate) != AXUIElementGetTypeID()) return;
    if (checkRole && ![attribute((AXUIElementRef)candidate, kAXRoleAttribute) isEqual:@"AXWindow"]) return;
    if (![windows containsObject:value]) [windows addObject:value];
}

// Some apps expose a main or focused window without listing it in AXWindows.
// Stay within this application's AX tree and never activate any window.
static NSArray *inspectableWindows(AXUIElementRef root, NSString **state, NSString **source, BOOL *limited) {
    AXError error;
    id list = readAttribute(root, kAXWindowsAttribute, &error);
    BOOL reportedEmpty = error == kAXErrorNoValue || ([list isKindOfClass:NSArray.class] && [list count] == 0);
    if ([list isKindOfClass:NSArray.class] && [list count] > 0) {
        *state = @"available";
        *source = @"windows";
        return list;
    }
    NSMutableArray *windows = [NSMutableArray array];
    addWindow(windows, attribute(root, kAXMainWindowAttribute), NO);
    addWindow(windows, attribute(root, kAXFocusedWindowAttribute), NO);
    if (windows.count) {
        *state = @"available";
        *source = @"mainOrFocused";
        return windows;
    }
    id children = attribute(root, kAXChildrenAttribute);
    if ([children isKindOfClass:NSArray.class]) {
        NSUInteger checked = MIN([children count], 8);
        *limited = checked < [children count];
        for (NSUInteger i = 0; i < checked; i++) addWindow(windows, children[i], YES);
    }
    *state = windows.count ? @"available" : reportedEmpty ? @"empty" : @"unavailable";
    if (windows.count) *source = @"appChildren";
    return windows;
}

typedef struct {
    unsigned visited, writable, pressable;
    BOOL limited;
    NSTimeInterval deadline;
} Inspection;

static void visit(AXUIElementRef element, unsigned depth, Inspection *counts, NSMutableDictionary *roles) {
    if (depth>12 || counts->visited>=220 || NSProcessInfo.processInfo.systemUptime>=counts->deadline) {
        counts->limited=YES;return;
    }
    counts->visited++;
    id role=attribute(element,kAXRoleAttribute);
    static NSSet *known;
    static dispatch_once_t once;
    dispatch_once(&once, ^{ known=[NSSet setWithArray:@[@"AXWindow",@"AXList",@"AXTable",@"AXOutline",@"AXRow",
        @"AXCell",@"AXTextArea",@"AXTextField",@"AXStaticText",@"AXButton",@"AXGroup",@"AXScrollArea",@"AXMenu"]]; });
    if ([role isKindOfClass:NSString.class] && [known containsObject:role]) {
        roles[role]=@([roles[role] unsignedIntValue]+1);
        if ([role isEqual:@"AXTextArea"] || [role isEqual:@"AXTextField"]) {
            Boolean settable=false;
            if (AXUIElementIsAttributeSettable(element,kAXValueAttribute,&settable)==kAXErrorSuccess && settable)
                counts->writable++;
        } else if ([role isEqual:@"AXButton"]) {
            CFArrayRef actions=NULL;
            if (AXUIElementCopyActionNames(element,&actions)==kAXErrorSuccess && actions) {
                if (CFArrayContainsValue(actions,CFRangeMake(0,CFArrayGetCount(actions)),kAXPressAction)) counts->pressable++;
                CFRelease(actions);
            }
        }
    }
    id children=attribute(element,kAXChildrenAttribute);
    if (![children isKindOfClass:NSArray.class]) return;
    NSUInteger limit=MIN([children count],48);
    if (limit<[children count]) counts->limited=YES;
    for (NSUInteger i=0;i<limit;i++) {
        if (counts->visited>=220 || NSProcessInfo.processInfo.systemUptime>=counts->deadline) {
            counts->limited=YES;break;
        }
        CFTypeRef child=(__bridge CFTypeRef)children[i];
        if (CFGetTypeID(child)==AXUIElementGetTypeID()) visit((AXUIElementRef)child,depth+1,counts,roles);
    }
}

// Called on a Node worker thread. Only target structure is read, never AXValue, title, or description.
static napi_value inspect(napi_env env,napi_callback_info info) {
    @autoreleasepool {
        NSRunningApplication *app=wechat();
        NSURL *url=app.bundleURL ?: [NSWorkspace.sharedWorkspace URLForApplicationWithBundleIdentifier:@"com.tencent.xinWeChat"];
        NSBundle *bundle = url ? [NSBundle bundleWithURL:url] : nil;
        id build = [bundle objectForInfoDictionaryKey:@"CFBundleVersion"];
        BOOL trusted=AXIsProcessTrusted();
        NSMutableDictionary *roles=[NSMutableDictionary dictionary];
        Inspection counts={.deadline=NSProcessInfo.processInfo.systemUptime+2.5};
        NSUInteger windows=0;
        NSString *windowEnumeration = @"notChecked", *windowSource = @"none";
        if (app && trusted) {
            AXUIElementRef root=AXUIElementCreateApplication(app.processIdentifier);
            AXUIElementSetMessagingTimeout(root,0.15);
            NSArray *list = inspectableWindows(root, &windowEnumeration, &windowSource, &counts.limited);
            windows = list.count;
            counts.limited |= windows > 3;
            for (NSUInteger i=0;i<MIN(windows,3);i++) {
                CFTypeRef item=(__bridge CFTypeRef)list[i];
                if (CFGetTypeID(item)==AXUIElementGetTypeID()) visit((AXUIElementRef)item,0,&counts,roles);
            }
            CFRelease(root);
        }
        return asJSON(env,@{@"installed":url ? @YES : @NO,@"running":app ? @YES : @NO,
                            @"version":bundleVersion(bundle),
                            @"build":[build isKindOfClass:NSString.class] ? build : @"",
                            @"access":trusted ? @YES : @NO,@"windows":@(windows),@"visited":@(counts.visited),
                            @"windowEnumeration":windowEnumeration,@"windowSource":windowSource,
                            @"roles":roles,@"limited":counts.limited ? @YES : @NO,@"writableInputs":@(counts.writable),
                            @"pressableButtons":@(counts.pressable),@"channelReady":@NO});
    }
}

static napi_value selectedText(napi_env env, napi_callback_info info) {
    @autoreleasepool {
        size_t count = 1, bytes = 0;
        napi_value arg;
        char buffer[321];
        if (napi_get_cb_info(env, info, &count, &arg, NULL, NULL) != napi_ok || count != 1 ||
            napi_get_value_string_utf8(env, arg, NULL, 0, &bytes) != napi_ok || bytes >= sizeof(buffer) ||
            napi_get_value_string_utf8(env, arg, buffer, sizeof(buffer), &bytes) != napi_ok)
            return asJSON(env, @{@"state": @"invalid_text"});
        NSString *text = [[NSString alloc] initWithBytes:buffer length:bytes encoding:NSUTF8StringEncoding];
        return asJSON(env, wealInspectSelectedText(text));
    }
}

static napi_value readAccountPane(napi_env env, napi_callback_info info) {
    @autoreleasepool { return asJSON(env, wealReadAccountPane(nil) ?: @{}); }
}

static NSDictionary *desktopArguments(napi_env env, napi_value pidArg, napi_value startArg) {
    double pid = 0, start = 0;
    if (napi_get_value_double(env, pidArg, &pid) != napi_ok || !(pid >= 2 && pid <= INT_MAX && floor(pid) == pid) ||
        napi_get_value_double(env, startArg, &start) != napi_ok ||
        !(start >= 1 && start <= 9007199254740991.0 && floor(start) == start)) return nil;
    return @{@"pid":@(pid), @"started_us":@(start)};
}

static napi_value readAccountPaneForInstance(napi_env env, napi_callback_info info) {
    @autoreleasepool {
        size_t count = 2;
        napi_value args[2];
        NSDictionary *instance = nil;
        if (napi_get_cb_info(env, info, &count, args, NULL, NULL) == napi_ok && count == 2)
            instance = desktopArguments(env, args[0], args[1]);
        return asJSON(env, (instance ? wealReadAccountPane(instance) : nil) ?: @{});
    }
}

static napi_value matchAccountPane(napi_env env, napi_callback_info info) {
    @autoreleasepool {
        size_t count = 3, bytes = 0;
        napi_value args[3], result;
        char idBytes[128];
        BOOL matches = NO;
        if (napi_get_cb_info(env, info, &count, args, NULL, NULL) == napi_ok && count == 3 &&
            napi_get_value_string_utf8(env, args[2], NULL, 0, &bytes) == napi_ok && bytes && bytes < sizeof(idBytes) &&
            napi_get_value_string_utf8(env, args[2], idBytes, sizeof(idBytes), &bytes) == napi_ok) {
            NSString *claimed = [[NSString alloc] initWithBytes:idBytes length:bytes encoding:NSASCIIStringEncoding];
            matches = wealAccountPaneMatches(desktopArguments(env, args[0], args[1]), claimed);
        }
        napi_get_boolean(env, matches, &result);
        return result;
    }
}

static napi_value scriptingCommands(napi_env env, napi_callback_info info) {
    @autoreleasepool {
        size_t count = 3;
        bool consent = false;
        double pid = 0, start = 0;
        napi_value args[3];
        if (napi_get_cb_info(env, info, &count, args, NULL, NULL) != napi_ok || count != 3 ||
            napi_get_value_bool(env, args[0], &consent) != napi_ok ||
            napi_get_value_double(env, args[1], &pid) != napi_ok ||
            napi_get_value_double(env, args[2], &start) != napi_ok)
            return asJSON(env, @{@"state":@"query_failed"});
        NSDictionary *expected = (pid == 0 && start == 0) ? nil : @{@"pid":@(pid), @"started_us":@(start)};
        return asJSON(env, wealReadScriptingCommands(consent, expected));
    }
}

NAPI_MODULE_INIT() {
    napi_property_descriptor methods[]={
        {"verifyDesktopInstance",NULL,verifyDesktopInstance,NULL,NULL,NULL,napi_default,NULL},
        {"matchAccountPane",NULL,matchAccountPane,NULL,NULL,NULL,napi_default,NULL},
        {"readAccountPane",NULL,readAccountPane,NULL,NULL,NULL,napi_default,NULL},
        {"readAccountPaneForInstance",NULL,readAccountPaneForInstance,NULL,NULL,NULL,napi_default,NULL},
        {"scriptingCommands",NULL,scriptingCommands,NULL,NULL,NULL,napi_default,NULL},
        {"detect",NULL,detect,NULL,NULL,NULL,napi_default,NULL},
        {"locate",NULL,locate,NULL,NULL,NULL,napi_default,NULL},
        {"inspect",NULL,inspect,NULL,NULL,NULL,napi_default,NULL},
        {"selectedText",NULL,selectedText,NULL,NULL,NULL,napi_default,NULL},
        {"start",NULL,start,NULL,NULL,NULL,napi_default,NULL},
        {"stop",NULL,stop,NULL,NULL,NULL,napi_default,NULL},
        {"events",NULL,events,NULL,NULL,NULL,napi_default,NULL}
    };
    napi_define_properties(env,exports,sizeof(methods)/sizeof(methods[0]),methods);
    return exports;
}
