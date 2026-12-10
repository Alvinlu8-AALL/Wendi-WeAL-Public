#pragma once
#import <Foundation/Foundation.h>
#import "../file-name.h"

NSDictionary *wealMediaEvent(NSDictionary *header, NSDictionary *scope);
BOOL wealValidMediaRequest(NSDictionary *request, NSDictionary *scope);
BOOL wealMediaKindsAllow(NSArray *kinds, NSString *kind, NSString *fileName);
// Validate the ready header/descriptor before reserving a chunk buffer. The
// final reply still hashes the actual immutable bytes after reassembly.
BOOL wealMediaDescriptorMatches(NSDictionary *descriptor, NSDictionary *header,
                                NSDictionary *request, NSDictionary *scope);
// Returns metadata and the immutable bytes it describes only for a matching original.
NSDictionary *wealMediaReply(NSDictionary *asset, NSDictionary *request, NSDictionary *scope);
