#pragma once
#import <Foundation/Foundation.h>

// Project visible fields of a type-5 link, type-6 file or type-57 quote into one event segment.
// Caller has already checked the outer native message type, account and route.
__attribute__((visibility("hidden"))) NSDictionary *wealVisibleCardSegment(NSString *xml, NSString *messageId);

// Display text only for the history component. No native identifiers, resource
// URLs or attachments are returned. An unsupported card has no display text.
__attribute__((visibility("default"))) NSString *wealVisibleHistoryCardText(NSString *xml, NSString *messageId);

// Keep only direct, unambiguous account IDs from the outer msgsource. Other
// fields and nested quoted-message metadata never leave the native decoder.
__attribute__((visibility("hidden"))) NSString *wealMentionSource(NSString *xml);
