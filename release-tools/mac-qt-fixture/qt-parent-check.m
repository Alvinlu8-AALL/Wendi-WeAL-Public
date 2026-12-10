#import "qt-window.h"
#import <sys/stat.h>
#import <unistd.h>

// The only target is this helper's parent, which provides a fresh window title
// over an anonymous pipe. All returned content is limited to fixed fixture labels.
int main(int argc, const char *argv[]) {
    @autoreleasepool {
        BOOL press = argc == 2 && strcmp(argv[1], "--fixture-press") == 0;
        if (argc != 1 && !press) return 2;
        char nonce[33] = {0};
        int declaredParent = 0;
        struct stat input;
        pid_t parent = getppid();
        if (fstat(STDIN_FILENO, &input) || !S_ISFIFO(input.st_mode) ||
            scanf("%d %32[0-9a-f]", &declaredParent, nonce) != 2 ||
            strlen(nonce) != 32 || declaredParent != parent || parent <= 1) return 2;

        NSString *title = [@"WeAL Qt fixture " stringByAppendingString:@(nonce)];
        NSArray *titles = @[title, [title stringByAppendingString:@" control"]];
        id root = CFBridgingRelease(AXUIElementCreateApplication(parent));
        AXUIElementSetMessagingTimeout(ax(root), 0.7);
        CFTypeRef value = NULL;
        AXError status = AXUIElementCopyAttributeValue(ax(root), kAXWindowsAttribute, &value);
        id windows = CFBridgingRelease(value), fixture = nil;
        if (status == kAXErrorSuccess && [windows isKindOfClass:NSArray.class]) {
            for (id window in windows) {
                pid_t owner = -1;
                if (CFGetTypeID((__bridge CFTypeRef)window) != AXUIElementGetTypeID() ||
                    AXUIElementGetPid(ax(window), &owner) != kAXErrorSuccess || owner != parent) continue;
                if ([titles containsObject:readAttribute(window, kAXTitleAttribute) ?: @""]) {
                    fixture = window;
                    break;
                }
            }
        }
        NSMutableDictionary *result = [@{@"trusted":(AXIsProcessTrusted() ? @YES : @NO), @"windows_status":@(status),
                                         @"matched_fixture":(fixture ? @YES : @NO)} mutableCopy];
        if (fixture) {
            NSArray *labels = @[@"Identical visible message", @"Only in the unopened private model",
                @"Only in the unopened group model", @"Chat B (1 unread)", @"fixture-AX-name-positive-control",
                @"fixture-AX-description-positive-control", @"740010000000000001", @"740010000000000002",
                @"740010000000000003", @"740010000000000004"];
            NSMutableDictionary *counts = [NSMutableDictionary dictionary];
            id editor = nil, button = nil;
            for (id element in elementsInWindow(fixture, parent)) {
                NSDictionary *attrs = strings(element);
                for (NSString *label in labels) {
                    for (NSString *text in attrs.allValues) {
                        if ([text containsString:label]) {
                            counts[label] = @([counts[label] integerValue] + 1);
                            break;
                        }
                    }
                }
                if ([attrs[@"AXRole"] isEqual:@"AXTextField"] &&
                    [attrs.allValues containsObject:@"fixture unsent draft"] &&
                    [attrs.allValues containsObject:@"Fixture composer"]) editor = element;
                if ([attrs[@"AXRole"] isEqual:@"AXButton"] &&
                    [attrs.allValues containsObject:@"Fixture send"]) button = element;
            }
            result[@"labels"] = counts;
            if (press && editor && button && [counts[@"Identical visible message"] integerValue] == 2) {
                AXError write = AXUIElementSetAttributeValue(ax(editor), kAXValueAttribute, CFSTR("fixture background reply"));
                result[@"write_status"] = @(write);
                if (write == kAXErrorSuccess)
                    result[@"press_status"] = @(AXUIElementPerformAction(ax(button), kAXPressAction));
            }
        }
        NSData *data = [NSJSONSerialization dataWithJSONObject:result options:0 error:NULL];
        if (!data || fwrite(data.bytes, 1, data.length, stdout) != data.length) return 1;
        return 0;
    }
}
