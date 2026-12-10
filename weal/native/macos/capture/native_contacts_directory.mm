#import "native_contacts_directory.h"
#include "../identifiers.h"

namespace {
constexpr NSUInteger pageSize = 128;
constexpr NSUInteger rowLimit = 50000;
constexpr NSUInteger labelLimit = 512;
constexpr NSUInteger labelBudget = 4 * 1024 * 1024;

bool rowID(id boxed, int64_t &value) {
    if (![boxed isKindOfClass:NSNumber.class] ||
        CFGetTypeID((__bridge CFTypeRef)boxed) == CFBooleanGetTypeID() ||
        CFNumberIsFloatType((__bridge CFNumberRef)boxed)) return false;
    return CFNumberGetValue((__bridge CFNumberRef)boxed, kCFNumberSInt64Type, &value);
}

bool copyLabel(id value, NSString *field, NSMutableDictionary *entry, NSUInteger &remaining) {
    if (value == NSNull.null) return true;
    if (![value isKindOfClass:NSString.class]) return false;
    NSString *label = value;
    NSUInteger bytes = [label lengthOfBytesUsingEncoding:NSUTF8StringEncoding];
    if (bytes > labelLimit || bytes > remaining || (label.length && !bytes)) return false;
    for (NSUInteger i = 0; i < label.length; ++i) {
        unichar character = [label characterAtIndex:i];
        if (character < 32 || (character >= 127 && character <= 159)) return false;
    }
    remaining -= bytes;
    entry[field] = [label copy];
    return true;
}
}

NSArray<NSDictionary *> *wealReadContactDirectoryRows(NSDictionary *scope,
    WEALContactDirectoryCurrent isCurrent, WEALContactDirectoryQuery query) {
    if (![scope isKindOfClass:NSDictionary.class] || !isCurrent || !query) return nil;
    NSString *selfID = scope[@"self_id"];
    if (!weal::person(weal::identifierBytes(selfID))) return nil;
    scope = [scope copy];
    NSString *first = @"SELECT rowid,username,nick_name,remark,alias FROM main.contact ORDER BY rowid LIMIT ?1";
    NSString *next = @"SELECT rowid,username,nick_name,remark,alias FROM main.contact WHERE rowid>?1 ORDER BY rowid LIMIT ?2";
    NSMutableArray<NSDictionary *> *entries = [NSMutableArray new];
    NSMutableSet<NSString *> *seen = [NSMutableSet new];
    NSNumber *after = nil;
    NSUInteger visited = 0, remaining = labelBudget;
    try {
        @try {
            while (true) {
                @autoreleasepool {
                    if (!isCurrent(scope)) return nil;
                    NSArray *args = after ? @[after, @(pageSize)] : @[@(pageSize)];
                    NSArray *batch = query(@"contact.db", after ? next : first, args, scope);
                    if (![batch isKindOfClass:NSArray.class] || batch.count > pageSize ||
                        batch.count > rowLimit - visited || !isCurrent(scope)) return nil;
                    visited += batch.count;
                    for (id row in batch) {
                        if (![row isKindOfClass:NSArray.class] || [row count] != 5) return nil;
                        int64_t idNumber = 0;
                        if (!rowID(row[0], idNumber) || (after && idNumber <= after.longLongValue)) return nil;
                        after = @(idNumber);
                        NSString *identifier = row[1];
                        if (![identifier isKindOfClass:NSString.class] || !identifier.length) return nil;
                        auto bytes = weal::identifierBytes(identifier);
                        bool group = weal::room(bytes);
                        if ((!group && !weal::person(bytes)) || [identifier isEqual:selfID]) continue;
                        if ([seen containsObject:identifier]) return nil;
                        [seen addObject:[identifier copy]];
                        NSMutableDictionary *entry = [@{@"id":[identifier copy], @"kind":group ? @"group" : @"private"} mutableCopy];
                        if (!copyLabel(row[2], @"nickname", entry, remaining) ||
                            !copyLabel(row[3], @"remark", entry, remaining) ||
                            !copyLabel(row[4], @"alias", entry, remaining)) return nil;
                        [entries addObject:[entry copy]];
                    }
                    if (batch.count < pageSize) break;
                }
            }
            [entries sortUsingComparator:^NSComparisonResult(NSDictionary *a, NSDictionary *b) {
                return [a[@"id"] compare:b[@"id"] options:NSLiteralSearch];
            }];
            return isCurrent(scope) ? [entries copy] : nil;
        } @catch (NSException *) { return nil; }
    } catch (...) { return nil; }
}
