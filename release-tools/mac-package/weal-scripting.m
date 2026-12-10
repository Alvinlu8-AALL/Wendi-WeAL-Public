// WeAL's explicit metadata exchange with the public Apple Events interface.
#import <Carbon/Carbon.h>
#import "desktop-target.h"
#import "weal-scripting.h"

static NSDictionary *failure(OSStatus code) {
    NSString *state = @"query_failed";
    switch (code) {
        case errAEEventWouldRequireUserConsent: state = @"consent_required"; break;
        case errAEEventNotPermitted: state = @"denied"; break;
        case errAEEventNotHandled: state = @"no_dynamic_dictionary"; break;
        case errAETimeout: state = @"timeout"; break;
        case procNotFound: state = @"target_changed"; break;
    }
    return @{@"state":state, @"os_status":@(code)};
}

static NSDictionary *attributes(NSXMLElement *element) {
    NSMutableDictionary *fields = [NSMutableDictionary dictionary];
    for (NSString *key in @[@"name", @"code", @"type"]) {
        NSString *value = [element attributeForName:key].stringValue;
        if (value.length && value.length <= 160) fields[key] = value;
    }
    return fields;
}

static NSDictionary *commandReport(NSData *data) {
    NSString *xml = [[NSString alloc] initWithData:data encoding:NSUTF8StringEncoding];
    if (!xml || [xml containsString:@"<!ENTITY"]) return @{@"state":@"invalid_dictionary"};
    NSXMLDocument *doc = [[NSXMLDocument alloc] initWithXMLString:xml
        options:NSXMLNodeLoadExternalEntitiesNever error:NULL];
    NSXMLElement *root = doc.rootElement;
    if (![root.name isEqual:@"dictionary"]) return @{@"state":@"invalid_dictionary"};
    NSArray *suites = [root elementsForName:@"suite"];
    NSMutableArray *commands = [NSMutableArray array];
    for (NSXMLElement *suite in suites) {
        for (NSXMLElement *command in [suite elementsForName:@"command"]) {
            if (commands.count >= 512) return @{@"state":@"too_large"};
            NSMutableDictionary *entry = [attributes(command) mutableCopy];
            entry[@"suite"] = attributes(suite);
            NSMutableArray *params = [NSMutableArray array];
            for (NSXMLNode *child in command.children) {
                if (child.kind != NSXMLElementKind) continue;
                if ([child.name isEqual:@"parameter"]) {
                    if (params.count >= 64) return @{@"state":@"too_large"};
                    [params addObject:attributes((NSXMLElement *)child)];
                } else if ([child.name isEqual:@"direct-parameter"] || [child.name isEqual:@"result"])
                    entry[child.name] = attributes((NSXMLElement *)child);
            }
            entry[@"parameters"] = params;
            [commands addObject:entry];
        }
    }
    // Scripting definitions can refer to further suites. Never load their URLs.
    BOOL includes = [root nodesForXPath:@"descendant::*[local-name()='include' and namespace-uri()='http://www.w3.org/2001/XInclude']"
                                  error:NULL].count > 0;
    return @{@"state":@"received", @"suites":@(suites.count), @"commands":commands, @"external_includes":@(includes)};
}

static NSDictionary *readReply(const AppleEvent *reply) {
    SInt32 appError = noErr;
    OSStatus err = AEGetParamPtr(reply, keyErrorNumber, typeSInt32, NULL, &appError, sizeof(appError), NULL);
    if (err != noErr && err != errAEDescNotFound) return failure(err);
    if (appError) return failure(appError);
    DescType type;
    Size length;
    err = AESizeOfParam(reply, keyDirectObject, &type, &length);
    if (err) return failure(err);
    if (length <= 0 || !(type == typeUTF8Text || type == typeData || type == typeChar))
        return @{@"state":@"invalid_dictionary"};
    if (length > 512 * 1024) return @{@"state":@"too_large"};
    NSMutableData *data = [NSMutableData dataWithLength:(NSUInteger)length];
    Size actual = 0;
    err = AEGetParamPtr(reply, keyDirectObject, type, NULL, data.mutableBytes, length, &actual);
    if (err) return failure(err);
    return actual == length ? commandReport(data) : @{@"state":@"invalid_dictionary"};
}

NSDictionary *wealReadScriptingCommands(BOOL requestPermission, NSDictionary *expected) {
    NSString *reason = nil;
    WEALDesktopTarget *target = [WEALDesktopTarget runningTargetWithError:&reason];
    if (!target) return @{@"state":reason};
    if ((requestPermission || expected) && ![target.instance isEqual:expected]) return @{@"state":@"target_changed"};
    // Target a PID; sending to a bundle ID could launch a different installation.
    NSAppleEventDescriptor *address = [NSAppleEventDescriptor descriptorWithProcessIdentifier:target.pid];
    if (!address) return @{@"state":@"query_failed"};
    const AEEventClass suite = kASAppleScriptSuite;
    const AEEventID event = 'gsdf'; // The documented dynamic scripting definition request.
    OSStatus err = AEDeterminePermissionToAutomateTarget(address.aeDesc, suite, event, requestPermission);
    if (err == errAEEventWouldRequireUserConsent)
        return @{@"state":@"consent_required", @"desktop_instance":target.instance};
    if (err) return failure(err);
    if (![target isCurrent]) return @{@"state":@"target_changed"};
    // Consent can take longer than the UI request. Its worker never sends an
    // event; the app starts the read separately if the request is still active.
    if (requestPermission) return @{@"state":@"permitted"};
    NSAppleEventDescriptor *query = [NSAppleEventDescriptor appleEventWithEventClass:suite eventID:event
        targetDescriptor:address returnID:kAutoGenerateReturnID transactionID:kAnyTransactionID];
    if (!query) return @{@"state":@"query_failed"};
    AppleEvent reply = {typeNull, NULL};
    err = AESendMessage(query.aeDesc, &reply,
        kAEWaitReply | kAENeverInteract | kAEDontReconnect | kAEDoNotPromptForUserConsent, 180);
    NSDictionary *report;
    if (![target isCurrent]) report = @{@"state":@"target_changed"};
    else report = err ? failure(err) : readReply(&reply);
    AEDisposeDesc(&reply);
    return report;
}
