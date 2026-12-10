#pragma once
#import <Foundation/Foundation.h>

// Capture-process-only metadata. Never publish this dictionary as a message or
// accept it over IPC. It contains credentials from the one routed original.
// This does not select native app/business/file-type parameters or start I/O.
NSDictionary *wealImageOriginalFields(NSString *xml);
