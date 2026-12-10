#pragma once
#import <Foundation/Foundation.h>
#include "image-identities.h"
#include "loading-policy.h"

// Shared by the companion's target check and the prepared client's control
// channel. A sealed manifest must identify one complete, known image tuple.
static inline BOOL wealPreparedImageMatches(NSDictionary *record) {
    if (![record isKindOfClass:NSDictionary.class] ||
        ![record[@"architecture"] isEqual:@"arm64"] ||
        ![record[@"loading_policy"] isEqual:@WEAL_LOADING_POLICY] ||
        ![record[@"source_bundle_identifier"] isEqual:@"com.tencent.xinWeChat"]) return NO;
    const char json[] = WEAL_IMAGE_IDENTITIES_JSON;
    NSData *bytes = [NSData dataWithBytes:json length:sizeof(json) - 1];
    NSDictionary *metadata = [NSJSONSerialization JSONObjectWithData:bytes options:0 error:NULL];
    for (NSDictionary *image in metadata[@"images"])
        if ([record[@"source_build"] isEqual:image[@"build"]] &&
            [record[@"core_uuid"] isEqual:image[@"uuid"]] &&
            [record[@"core_arm64_sha256"] isEqual:image[@"sha256"]]) return YES;
    return NO;
}
