#pragma once
#import <Foundation/Foundation.h>

// Returns the visible WeChat ID and the verified process instance from the
// current Account settings pane. The visible ID is independent of routing IDs.
NSDictionary *wealReadAccountPane(NSDictionary *expectedInstance);
BOOL wealAccountPaneMatches(NSDictionary *instance, NSString *claimedID);
