#pragma once
#import <Foundation/Foundation.h>

// Display metadata only; never use the sender's filename as a filesystem path.
// Keep this policy aligned with mac/onebot-attachment.cjs and the document reader.
inline BOOL wealValidMediaFileName(id name) {
    if (![name isKindOfClass:NSString.class] || ![name length] || [name length] > 150 ||
        ![name isEqual:[name stringByTrimmingCharactersInSet:NSCharacterSet.whitespaceAndNewlineCharacterSet]]) return NO;
    return [name rangeOfString:@"[/\\\\:\\p{C}]" options:NSRegularExpressionSearch].location == NSNotFound &&
        [@[@"pdf", @"docx", @"xlsx", @"pptx", @"gif", @"mp4"] containsObject:[[name pathExtension] lowercaseString]];
}
inline NSString *wealMediaFileContentKind(NSString *name) {
    if (!wealValidMediaFileName(name)) return nil;
    NSString *ext = name.pathExtension.lowercaseString;
    return [ext isEqual:@"gif"] ? @"emoticon" : ([ext isEqual:@"mp4"] ? @"video" : nil);
}
