#pragma once
#import <Foundation/Foundation.h>

NS_ASSUME_NONNULL_BEGIN

// The source owns a single stable, read-only snapshot already verified for
// scope. Execute each fixed SELECT in that snapshot. Return nil on any read or
// lifetime error. Return SQLite INTEGER as signed NSNumber, TEXT as NSString,
// and NULL as NSNull. An empty array means normal completion of the SELECT.
typedef NSArray<NSArray *> * _Nullable (^WEALContactDirectoryQuery)(NSString *database,
    NSString *statement, NSArray *parameters, NSDictionary *scope);
typedef BOOL (^WEALContactDirectoryCurrent)(NSDictionary *scope);

// Enumerate routable IDs and labels from an explicitly authorized snapshot.
// The caller checks the login, consent and snapshot lease in isCurrent.
// Returns nil on any incomplete scan. Does not open a database or enable a
// contacts capability. Self and IDs outside the existing selector are omitted.
NSArray<NSDictionary *> * _Nullable wealReadContactDirectoryRows(NSDictionary *scope,
    WEALContactDirectoryCurrent isCurrent, WEALContactDirectoryQuery query);

NS_ASSUME_NONNULL_END
