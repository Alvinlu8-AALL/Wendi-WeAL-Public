#pragma once
#import "native_download.h"

// Capture-process-only adapter for the pinned 270604 image. It copies an
// already routed decoder result, never reads a process or starts I/O. No
// credentials or native request options may be supplied through IPC.
bool wealNativeImageAttachment(NSDictionary *decoded, NSDictionary *scope,
                               uintptr_t imageBase, WEALNativeAttachment &output);
