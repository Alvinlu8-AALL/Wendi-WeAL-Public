#pragma once
#import "native_download.h"

// Already authorized, routed private decoder output only. No native call or
// I/O here; never accept this dictionary from an IPC peer.
bool wealNativeVideoAttachment(NSDictionary *decoded, NSDictionary *scope,
                               uintptr_t imageBase, WEALNativeAttachment &output);
