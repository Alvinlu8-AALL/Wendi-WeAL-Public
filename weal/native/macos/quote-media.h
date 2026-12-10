#pragma once
#import <Foundation/Foundation.h>
#include <initializer_list>

inline NSString *wealQuoteMediaKind(uint32_t type) {
    switch (type) {
        case 3: return @"image";
        case 34: return @"voice";
        case 43: return @"video";
        case 47: return @"emoticon";
        case 49: return @"file";
        default: return nil;
    }
}
inline uint32_t wealQuoteMediaType(id kind) {
    for (uint32_t type : {3u, 34u, 43u, 47u, 49u})
        if ([wealQuoteMediaKind(type) isEqual:kind]) return type;
    return 0;
}
inline NSArray *wealQuoteMediaSubset(id requested, id available) {
    if (![requested isKindOfClass:NSArray.class] || ![available isKindOfClass:NSArray.class]) return @[];
    NSMutableArray *result = [NSMutableArray new];
    for (id kind in requested)
        if (wealQuoteMediaType(kind) && [available containsObject:kind] && ![result containsObject:kind])
            [result addObject:kind];
    return [result copy];
}
