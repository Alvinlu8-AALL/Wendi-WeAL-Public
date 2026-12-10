#pragma once
#import <Foundation/Foundation.h>

// A source can supply scope separately, but any identity fields on the
// original itself must agree before that original is projected or forwarded.
static inline BOOL wealCaptureMatches(NSDictionary *original, NSDictionary *scope) {
    if (![original isKindOfClass:NSDictionary.class] || !scope) return NO;
    for (NSString *key in @[@"self_id", @"login_session_id", @"desktop_instance"]) {
        id value = original[key];
        if (value && ![scope[key] isEqual:value]) return NO;
    }
    return YES;
}
