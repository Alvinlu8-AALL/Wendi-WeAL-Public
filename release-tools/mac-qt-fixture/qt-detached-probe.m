#import "qt-window.h"
#import <sys/stat.h>
#import <unistd.h>

// Keep references obtained from two known fixture windows. After enrollment both
// titles can change. Never use the currently selected chat or a global AX element.
static NSDictionary *controls(id window, pid_t parent) {
    NSMutableDictionary *found = [NSMutableDictionary dictionary];
    found[@"window"] = window;
    for (id element in elementsInWindow(window, parent)) {
        NSDictionary *attrs = strings(element);
        if ([attrs[@"AXRole"] isEqual:@"AXTextField"] &&
            [attrs.allValues containsObject:@"Fixture detached composer"])
            found[@"editor"] = element;
        if ([attrs[@"AXRole"] isEqual:@"AXButton"] &&
            [attrs.allValues containsObject:@"Fixture detached send"])
            found[@"button"] = element;
    }
    return found;
}

static NSDictionary *labels(id window, pid_t parent) {
    NSArray *keys = @[
        @"Same incoming bubble", @"Only in closed chat D", @"740020000000000001", @"740020000000000002",
        @"740020000000000003", @"740020000000000004", @"fixture-group-member", @"fixture-logged-account",
        @"fixture-private-id", @"fixture-room@chatroom"
    ];
    NSMutableDictionary *hits = [NSMutableDictionary dictionary];
    for (id element in elementsInWindow(window, parent)) {
        NSArray *values = strings(element).allValues;
        for (NSString *key in keys)
            if ([values containsObject:key])
                hits[key] = @([hits[key] integerValue] + 1);
    }
    return hits;
}

static NSDictionary *submit(NSDictionary *handles) {
    if (!handles[@"editor"] || !handles[@"button"])
        return @{@"missing_controls" : @YES};
    AXError write = AXUIElementSetAttributeValue(ax(handles[@"editor"]), kAXValueAttribute,
                                                 CFSTR("Fixed detached reply"));
    if (write != kAXErrorSuccess)
        return @{@"write" : @(write)};
    return @{
        @"write" : @(write),
        @"press" : @(AXUIElementPerformAction(ax(handles[@"button"]), kAXPressAction))
    };
}

static void observe(AXObserverRef observer, AXUIElementRef source, CFStringRef name, void *context) {
    pid_t owner = 0;
    if (AXUIElementGetPid(source, &owner) || owner != getppid())
        return;
    NSDictionary *state = (__bridge NSDictionary *)context;
    NSMutableArray *events = state[@"events"];
    if (events.count >= 128)
        return;
    id item = (__bridge id)source;
    id window = readAttribute(item, kAXWindowAttribute);
    NSString *room = @"unresolved";
    for (NSString *key in state[@"saved"]) {
        id retained = state[@"saved"][key][@"window"];
        if ([item isEqual:retained] || [window isEqual:retained])
            room = key;
    }
    [events addObject:@{@"notification" : (__bridge NSString *)name, @"window" : room}];
}

static void emit(NSDictionary *result) {
    NSData *data = [NSJSONSerialization dataWithJSONObject:result options:0 error:NULL];
    if (!data || fwrite(data.bytes, 1, data.length, stdout) != data.length)
        exit(1);
    putchar('\n');
    fflush(stdout);
}

int main(void) {
    @autoreleasepool {
        int pid = 0;
        char nonce[33] = {0}, line[100];
        struct stat input;
        if (fstat(STDIN_FILENO, &input) || !S_ISFIFO(input.st_mode) || !fgets(line, sizeof(line), stdin) ||
            sscanf(line, "%d %32[0-9a-f]", &pid, nonce) != 2 || strlen(nonce) != 32 || pid != getppid() ||
            pid <= 1)
            return 2;
        NSString *prefix = [NSString stringWithFormat:@"WeAL Qt fixture %s ", nonce];
        NSString *duplicate = [prefix stringByAppendingString:@"same name"];
        id root = CFBridgingRelease(AXUIElementCreateApplication(pid));
        AXUIElementSetMessagingTimeout(ax(root), 1.5);
        NSMutableDictionary *saved = [NSMutableDictionary dictionary];
        NSMutableArray *events = [NSMutableArray array];
        __attribute__((objc_precise_lifetime)) NSDictionary *observation =
            @{@"saved" : saved, @"events" : events};
        AXObserverRef observer = NULL;
        while (fgets(line, sizeof(line), stdin))
            @autoreleasepool {
                NSString *op = [@(line) stringByTrimmingCharactersInSet:NSCharacterSet.newlineCharacterSet];
                if ([op isEqual:@"bind"] || [op isEqual:@"read"]) {
                    CFTypeRef value = NULL;
                    AXError status = AXUIElementCopyAttributeValue(ax(root), kAXWindowsAttribute, &value);
                    id windows = CFBridgingRelease(value);
                    NSMutableArray *current = [NSMutableArray array];
                    NSUInteger named = 0;
                    for (id w in [windows isKindOfClass:NSArray.class] ? windows : @[]) {
                        pid_t owner = -1;
                        if (AXUIElementGetPid(ax(w), &owner) || owner != pid)
                            continue;
                        id title = readAttribute(w, kAXTitleAttribute);
                        if (![title isKindOfClass:NSString.class] || ![title hasPrefix:prefix])
                            continue;
                        named += [title isEqual:duplicate];
                        [current addObject:labels(w, pid)];
                        if ([op isEqual:@"bind"])
                            for (NSString *room in @[ @"private", @"group" ]) {
                                if ([title isEqual:[prefix stringByAppendingString:room]]) {
                                    if (saved[room])
                                        return 2;
                                    saved[room] = controls(w, pid);
                                }
                            }
                    }
                    NSMutableDictionary *byHandle = [NSMutableDictionary dictionary];
                    for (NSString *room in saved)
                        byHandle[room] = labels(saved[room][@"window"], pid);
                    emit(@{
                        @"windows_status" : @(status),
                        @"bound" : @(saved.count),
                        @"same_title_windows" : @(named),
                        @"windows" : current,
                        @"retained" : byHandle
                    });
                } else if ([op isEqual:@"observe"] && !observer) {
                    AXError code = AXObserverCreate(pid, observe, &observer);
                    NSMutableDictionary *registration = [NSMutableDictionary dictionary];
                    if (!code) {
                        for (NSString *name in @[
                                 @"AXCreated", @"AXValueChanged", @"AXTitleChanged", @"AXRowCountChanged",
                                 @"AXLayoutChanged", @"AXSelectedRowsChanged"
                             ]) {
                            registration[name] =
                                @(AXObserverAddNotification(observer, ax(root), (__bridge CFStringRef)name,
                                                            (__bridge void *)observation));
                        }
                        CFRunLoopAddSource(CFRunLoopGetCurrent(), AXObserverGetRunLoopSource(observer),
                                           kCFRunLoopDefaultMode);
                    }
                    emit(@{@"create" : @(code), @"registration" : registration});
                } else if ([op isEqual:@"notices"] && observer) {
                    CFRunLoopRunInMode(kCFRunLoopDefaultMode, 0.6, false);
                    emit(@{@"events" : events});
                    [events removeAllObjects];
                } else if ([op isEqual:@"private"] || [op isEqual:@"group"]) {
                    emit(submit(saved[op]));
                } else
                    return 2;
            }
        if (observer) {
            CFRunLoopRemoveSource(CFRunLoopGetCurrent(), AXObserverGetRunLoopSource(observer),
                                  kCFRunLoopDefaultMode);
            CFRelease(observer);
        }
    }
    return 0;
}
