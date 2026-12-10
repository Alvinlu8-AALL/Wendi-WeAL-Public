#pragma once
#import <Foundation/Foundation.h>

static inline bool validServerID(NSString *value) {
    if (![value isKindOfClass:NSString.class] || !value.length || value.length > 20 ||
        [value characterAtIndex:0] == '0') return false;
    for (NSUInteger i = 0; i < value.length; ++i) {
        unichar digit = [value characterAtIndex:i];
        if (digit < '0' || digit > '9') return false;
    }
    return value.length < 20 || [value compare:@"18446744073709551615" options:NSLiteralSearch] != NSOrderedDescending;
}

static inline NSString *incomingServerID(id value) {
    if ([value isKindOfClass:NSNumber.class]) {
        if (CFGetTypeID((__bridge CFTypeRef)value) == CFBooleanGetTypeID()) return nil;
        if (CFNumberIsFloatType((__bridge CFNumberRef)value)) {
            double number = [value doubleValue];
            if (!(number >= 1 && number <= 9007199254740991.0) ||
                [value compare:@((uint64_t)number)] != NSOrderedSame) return nil;
            value = @((uint64_t)number);
        }
        // Format native integers before JSON serialization can round them in JS.
        value = [value stringValue];
    }
    return validServerID(value) ? [value copy] : nil;
}
