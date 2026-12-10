#pragma once
#import "native_download.h"

// Only the capture-private output from the same authorized original.
bool wealNativeFileAttachment(NSDictionary *decoded, NSDictionary *scope,
                              uintptr_t imageBase, WEALNativeAttachment &output);
