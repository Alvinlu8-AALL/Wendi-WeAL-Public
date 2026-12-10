#import <AppKit/AppKit.h>
#import <ApplicationServices/ApplicationServices.h>
#import <libproc.h>
#import <sys/stat.h>
#import <unistd.h>

// The observer launches its own fixture. There is no option to observe another application.
static NSString *processPath(pid_t pid) {
    char path[PROC_PIDPATHINFO_MAXSIZE] = {0};
    return proc_pidpath(pid, path, sizeof(path)) > 0 ? @(path) : nil;
}

static void sendLine(FILE *file, NSString *line) {
    fprintf(file, "%s\n", line.UTF8String);
    fflush(file);
}

static NSString *readLine(FILE *file) {
    char buffer[4096];
    if (!fgets(buffer, sizeof(buffer), file)) return nil;
    return [@(buffer) stringByTrimmingCharactersInSet:NSCharacterSet.newlineCharacterSet];
}

static NSArray<NSDictionary *> *model(void) {
    uint64_t base;
    arc4random_buf(&base, sizeof(base));
    base = (base | (UINT64_C(1) << 63)) & ~UINT64_C(1);
    NSNumber *time = @((long long)(NSDate.date.timeIntervalSince1970 * 1000));
    NSString *text = @"Fixture message", *account = @"fixture-login-one";
    return @[
        @{@"account":account, @"chat":@"fixture-chat-B-id", @"member":@"fixture-chat-B-id",
          @"message":@(base).stringValue, @"text":text, @"time":time, @"direction":@"incoming"},
        @{@"account":account, @"chat":@"fixture-group@chatroom", @"member":@"fixture-member", @"mention":account,
          @"message":@(base + 1).stringValue, @"text":text, @"time":time, @"direction":@"incoming"}
    ];
}

static NSAccessibilityElement *makeElement(id parent, NSString *role, NSString *label, NSString *identifier) {
    NSAccessibilityElement *element = [NSAccessibilityElement accessibilityElementWithRole:role frame:NSZeroRect
        label:label parent:parent];
    element.accessibilityIdentifier = identifier;
    return element;
}

static NSAccessibilityElement *messageElement(NSDictionary *row, NSMutableArray *retained) {
    // The test program explicitly publishes these identities on an offscreen accessibility tree.
    NSAccessibilityElement *account = makeElement(NSApp, NSAccessibilityGroupRole, @"Account", row[@"account"]);
    NSAccessibilityElement *chat = makeElement(account, NSAccessibilityGroupRole, @"Chat", row[@"chat"]);
    NSAccessibilityElement *member = makeElement(chat, NSAccessibilityGroupRole, @"Member", row[@"member"]);
    NSAccessibilityElement *message = makeElement(member, NSAccessibilityStaticTextRole, row[@"text"], row[@"message"]);
    account.accessibilityChildren = @[chat];
    chat.accessibilityChildren = @[member];
    member.accessibilityChildren = @[message];
    [retained addObjectsFromArray:@[account, chat, member, message]];
    return message;
}

static void bindMessageElement(NSAccessibilityElement *message, NSDictionary *row, NSString *label) {
    NSAccessibilityElement *member = message.accessibilityParent;
    NSAccessibilityElement *chat = member.accessibilityParent;
    NSAccessibilityElement *account = chat.accessibilityParent;
    account.accessibilityIdentifier = row[@"account"];
    chat.accessibilityIdentifier = row[@"chat"];
    member.accessibilityIdentifier = row[@"member"];
    message.accessibilityIdentifier = row[@"message"];
    message.accessibilityLabel = label;
}

static void postMessage(id element, NSDictionary *row, BOOL extra) {
    NSString *body = [element isKindOfClass:NSAccessibilityElement.class] ? [element accessibilityLabel] : row[@"text"];
    NSMutableDictionary *info = [@{NSAccessibilityAnnouncementKey:body,
        NSAccessibilityPriorityKey:@(NSAccessibilityPriorityHigh)} mutableCopy];
    if (extra) {
        // These fields exist only in the cooperating fixture.
        for (NSString *key in @[@"account", @"chat", @"member", @"message", @"time", @"direction", @"mention"]) {
            if (row[key]) info[[@"Fixture_" stringByAppendingString:key]] = row[key];
        }
    }
    NSAccessibilityPostNotificationWithUserInfo(element, NSAccessibilityAnnouncementRequestedNotification, info);
}

static int runSender(void) {
    struct stat input;
    if (fstat(STDIN_FILENO, &input) != 0 || !(S_ISFIFO(input.st_mode) || S_ISSOCK(input.st_mode))) {
        NSLog(@"fixture requires an IPC input pipe or socket");
        return 2;
    }
    if (![processPath(getpid()) isEqual:processPath(getppid())]) {
        NSLog(@"fixture requires its own observer parent");
        return 2;
    }
    [NSApplication sharedApplication];
    [NSApp setActivationPolicy:NSApplicationActivationPolicyProhibited];
    if (NSApp.activationPolicy != NSApplicationActivationPolicyProhibited) {
        NSLog(@"fixture could not prohibit activation");
        return 3;
    }
    [NSApp finishLaunching];
    if ([[NSWorkspace sharedWorkspace] isVoiceOverEnabled]) {
        sendLine(stdout, @"voice_over_enabled");
        return 4;
    }
    __block NSArray *messages = @[];
    __block NSAccessibilityElement *reusedElement = nil;
    NSMutableArray *retained = [NSMutableArray array];
    sendLine(stdout, @"ready");
    dispatch_async(dispatch_get_global_queue(QOS_CLASS_USER_INITIATED, 0), ^{
        for (;;) {
            @autoreleasepool {
                NSString *command = readLine(stdin);
                if (!command || [command isEqual:@"stop"]) break;
                dispatch_sync(dispatch_get_main_queue(), ^{
                    BOOL accepted = YES;
                    if ([command isEqual:@"truth"]) {
                        NSData *json = [NSJSONSerialization dataWithJSONObject:messages options:0 error:NULL];
                        sendLine(stdout, [[NSString alloc] initWithData:json encoding:NSUTF8StringEncoding]);
                        return;
                    }
                    if ([command isEqual:@"silent"]) {
                        messages = model();
                    } else if ([command isEqual:@"ping"]) {
                        NSAccessibilityPostNotification(NSApp, NSAccessibilityTitleChangedNotification);
                    } else if (messages.count == 2 && [@[@"reuse-private", @"reuse-group", @"reuse-contrast"] containsObject:command]) {
                        NSDictionary *privateRow = messages[0], *groupRow = messages[1];
                        NSDictionary *origin = [command isEqual:@"reuse-group"] ? groupRow : privateRow;
                        BOOL contrast = [command isEqual:@"reuse-contrast"];
                        if (!reusedElement) reusedElement = messageElement(origin, retained);
                        bindMessageElement(reusedElement, origin, contrast ? @"Private label at publication" : origin[@"text"]);
                        postMessage(reusedElement, origin, NO);
                        // The observer waits for our acknowledgement before servicing its callback.
                        bindMessageElement(reusedElement, groupRow, contrast ? @"Group label after reuse" : groupRow[@"text"]);
                    } else if (messages.count == 2 && [@[@"plain-private",@"plain-group",@"extra-private",@"extra-group",@"row-private",@"row-group"] containsObject:command]) {
                        NSDictionary *row = messages[[command hasSuffix:@"group"] ? 1 : 0];
                        id element = NSApp;
                        if ([command hasPrefix:@"row"]) element = messageElement(row, retained);
                        postMessage(element, row, [command hasPrefix:@"extra"]);
                    } else {
                        accepted = NO;
                    }
                    NSUInteger visible = 0;
                    for (NSWindow *window in NSApp.windows) if (window.isVisible) visible++;
                    sendLine(stdout, [NSString stringWithFormat:@"%d %lu %lu %d", accepted,
                        (unsigned long)messages.count, (unsigned long)visible, (int)NSApp.active]);
                });
            }
        }
        dispatch_async(dispatch_get_main_queue(), ^{ [NSApp terminate:nil]; });
    });
    [NSApp run];
    return 0;
}

typedef struct {
    pid_t child;
    __unsafe_unretained NSMutableArray *sources;
    __unsafe_unretained NSMutableArray *events;
} Observation;

static id attribute(AXUIElementRef element, CFStringRef key) {
    CFTypeRef value = NULL;
    if (AXUIElementCopyAttributeValue(element, key, &value) != kAXErrorSuccess) return nil;
    return CFBridgingRelease(value);
}

static NSArray *sourceChain(AXUIElementRef element, pid_t child) {
    id current = (__bridge id)element;
    NSMutableArray *result = [NSMutableArray array];
    for (int depth = 0; current && depth < 5; depth++) {
        if (CFGetTypeID((__bridge CFTypeRef)current) != AXUIElementGetTypeID()) break;
        AXUIElementRef node = (__bridge AXUIElementRef)current;
        pid_t owner = -1;
        if (AXUIElementGetPid(node, &owner) != kAXErrorSuccess || owner != child) break;
        id role = attribute(node, kAXRoleAttribute), identifier = attribute(node, kAXIdentifierAttribute);
        [result addObject:@{@"role":[role isKindOfClass:NSString.class] ? role : @"",
            @"identifier":[identifier isKindOfClass:NSString.class] ? identifier : @""}];
        if ([role isEqual:(__bridge id)kAXApplicationRole]) break;
        current = attribute(node, kAXParentAttribute);
    }
    return result;
}

static void received(AXObserverRef unused, AXUIElementRef element, CFStringRef notification,
                     CFDictionaryRef details, void *context) {
    (void)unused;
    Observation *state = context;
    pid_t owner = -1;
    if (AXUIElementGetPid(element, &owner) != kAXErrorSuccess || owner != state->child) return;
    NSDictionary *info = (__bridge NSDictionary *)details;
    NSMutableDictionary *scalars = [NSMutableDictionary dictionary];
    for (id key in info) {
        id value = info[key];
        if ([key isKindOfClass:NSString.class] && ([value isKindOfClass:NSString.class] ||
                [value isKindOfClass:NSNumber.class])) scalars[key] = value;
    }
    id source = (__bridge id)element;
    NSUInteger index = [state->sources indexOfObject:source];
    if (index == NSNotFound) {
        index = state->sources.count;
        [state->sources addObject:source];
    }
    [state->events addObject:@{@"name":(__bridge NSString *)notification, @"source_token":@(index), @"source_chain":sourceChain(element, owner),
        @"keys":info ? [info.allKeys sortedArrayUsingSelector:@selector(compare:)] : @[], @"fields":scalars}];
}

static void observeFor(NSTimeInterval seconds) {
    NSDate *end = [NSDate dateWithTimeIntervalSinceNow:seconds];
    while (end.timeIntervalSinceNow > 0) CFRunLoopRunInMode(kCFRunLoopDefaultMode, end.timeIntervalSinceNow, false);
}

static void observeUntil(NSArray<NSDictionary *> *events, NSString *name) {
    NSDate *deadline = [NSDate dateWithTimeIntervalSinceNow:2];
    while (deadline.timeIntervalSinceNow > 0) {
        for (NSDictionary *event in events) {
            if ([event[@"name"] isEqual:name]) return;
        }
        CFRunLoopRunInMode(kCFRunLoopDefaultMode, deadline.timeIntervalSinceNow, true);
    }
}

static int runObserver(NSString *ownPath) {
    NSTask *child = [NSTask new];
    child.executableURL = [NSURL fileURLWithPath:ownPath];
    child.arguments = @[@"--owned-sender"];
    NSPipe *input = [NSPipe pipe], *output = [NSPipe pipe];
    child.standardInput = input;
    child.standardOutput = output;
    NSError *error = nil;
    if (![child launchAndReturnError:&error]) { NSLog(@"launch: %@",error); return 5; }
    pid_t pid = child.processIdentifier;
    FILE *commands = fdopen(dup(input.fileHandleForWriting.fileDescriptor), "w");
    FILE *replies = fdopen(dup(output.fileHandleForReading.fileDescriptor), "r");
    if (!commands || !replies) { [child terminate]; [child waitUntilExit]; return 6; }
    AXUIElementRef root = NULL;
    AXObserverRef observer = NULL;
    int status = 0;
    @try {
        NSString *hello = readLine(replies);
        if (![hello isEqual:@"ready"] || ![ownPath isEqual:processPath(pid)]) {
            NSLog(@"fixture unavailable: %@", hello);
            return 7;
        }
        root = AXUIElementCreateApplication(pid);
        NSMutableArray *events = [NSMutableArray array];
        __attribute__((objc_precise_lifetime)) NSMutableArray *sources = [NSMutableArray array];
        Observation state = {pid, sources, events};
        AXError code = AXObserverCreateWithInfoCallback(pid, received, &observer);
        if (code != kAXErrorSuccess) { NSLog(@"observer: %d", code); return 8; }
        NSMutableDictionary *registration = [NSMutableDictionary dictionary], *phases = [NSMutableDictionary dictionary];
        for (NSString *name in @[NSAccessibilityAnnouncementRequestedNotification, NSAccessibilityTitleChangedNotification]) {
            registration[name] = @(AXObserverAddNotification(observer, root, (__bridge CFStringRef)name, &state));
        }
        CFRunLoopAddSource(CFRunLoopGetCurrent(), AXObserverGetRunLoopSource(observer), kCFRunLoopDefaultMode);
        observeFor(0.2);
        for (NSString *phase in @[@"silent",@"ping",@"plain-private",@"plain-group",@"row-private",@"row-group",
                                  @"extra-private",@"extra-group",@"reuse-private",@"reuse-group",@"reuse-contrast"]) {
            [events removeAllObjects];
            sendLine(commands, phase);
            NSString *ack = readLine(replies);
            if (![ack isEqual:@"1 2 0 0"]) { NSLog(@"unexpected fixture state: %@", ack); status = 9; break; }
            if ([phase isEqual:@"silent"]) {
                observeFor(0.65);
            } else {
                NSString *expected = [phase isEqual:@"ping"] ? NSAccessibilityTitleChangedNotification
                    : NSAccessibilityAnnouncementRequestedNotification;
                observeUntil(events, expected);
                observeFor(0.05);
            }
            phases[phase] = [events copy];
        }
        CFRunLoopRemoveSource(CFRunLoopGetCurrent(), AXObserverGetRunLoopSource(observer), kCFRunLoopDefaultMode);
        if (status == 0) {
            sendLine(commands, @"truth");
            NSString *truth = readLine(replies);
            if (!truth) return 10;
            id originals = [NSJSONSerialization JSONObjectWithData:[truth dataUsingEncoding:NSUTF8StringEncoding] options:0 error:&error];
            if (![originals isKindOfClass:NSArray.class] || [originals count] != 2) return 10;
            NSDictionary *report = @{@"registration":registration, @"phases":phases, @"originals":originals,
                @"source":@"separate owned process", @"visible_windows":@0, @"activated":@NO,
                @"announcement_field":NSAccessibilityAnnouncementKey, @"priority_field":NSAccessibilityPriorityKey};
            NSData *json = [NSJSONSerialization dataWithJSONObject:report options:NSJSONWritingPrettyPrinted error:&error];
            if (!json || fwrite(json.bytes, 1, json.length, stdout) != json.length) return 10;
            putchar('\n');
        }
    } @finally {
        if (observer) CFRelease(observer);
        if (root) CFRelease(root);
        if (child.running) sendLine(commands, @"stop");
        fclose(commands);
        fclose(replies);
        [child waitUntilExit];
    }
    return status ? status : child.terminationStatus;
}

int main(int argc, const char *argv[]) {
    @autoreleasepool {
        signal(SIGPIPE, SIG_IGN);
        if (argc == 2 && strcmp(argv[1], "--owned-sender") == 0) return runSender();
        if (argc != 1) return 1;
        return runObserver(processPath(getpid()));
    }
}
