#import "../weal/native/macos/capture/native_contacts_directory.h"
#include <cstdio>
#include <cstdlib>
#include <memory>
#include <sqlite3.h>

namespace {
unsigned checks = 0;
void expect(bool condition, const char *reason) {
    ++checks;
    if (!condition) { std::fprintf(stderr, "%s\n", reason); std::abort(); }
}

NSArray<NSArray *> *rows(sqlite3 *db, NSString *sql, NSArray *args) {
    sqlite3_stmt *statement = nullptr;
    if (sqlite3_prepare_v2(db, sql.UTF8String, -1, &statement, nullptr) != SQLITE_OK) return nil;
    std::unique_ptr<sqlite3_stmt, decltype(&sqlite3_finalize)> guard(statement, sqlite3_finalize);
    if (!sqlite3_stmt_readonly(statement) || sqlite3_column_count(statement) != 5 ||
        sqlite3_bind_parameter_count(statement) != static_cast<int>(args.count)) return nil;
    int parameter = 1;
    for (NSNumber *arg in args)
        if (sqlite3_bind_int64(statement, parameter++, arg.longLongValue) != SQLITE_OK) return nil;
    NSMutableArray *result = [NSMutableArray new];
    int status;
    while ((status = sqlite3_step(statement)) == SQLITE_ROW) {
        NSMutableArray *row = [NSMutableArray new];
        for (int column = 0; column < 5; column++) {
            switch (sqlite3_column_type(statement, column)) {
                case SQLITE_INTEGER: [row addObject:@(sqlite3_column_int64(statement, column))]; break;
                case SQLITE_NULL: [row addObject:NSNull.null]; break;
                case SQLITE_TEXT: {
                    const auto *bytes = sqlite3_column_text(statement, column);
                    int length = sqlite3_column_bytes(statement, column);
                    NSString *text = [[NSString alloc] initWithBytes:bytes length:(NSUInteger)length encoding:NSUTF8StringEncoding];
                    if (!text) return nil;
                    [row addObject:text]; break;
                }
                default: return nil;
            }
        }
        [result addObject:row];
    }
    return status == SQLITE_DONE ? result : nil;
}
}

int main() { @autoreleasepool {
    sqlite3 *memory = nullptr;
    expect(sqlite3_open(":memory:", &memory) == SQLITE_OK, "owned SQLite opens");
    std::unique_ptr<sqlite3, decltype(&sqlite3_close)> database(memory, sqlite3_close);
    const char *schema = "CREATE TABLE contact(username TEXT,nick_name TEXT,remark TEXT,alias TEXT);"
        "INSERT INTO contact(rowid,username,nick_name,remark,alias) VALUES"
        "(-9223372036854775808,'aa_fixture@chatroom','假群 🌿',NULL,''),"
        "(-20,'wxid_fixture_self','self',NULL,NULL),(-19,'gh_fixture_account','out of scope',NULL,NULL),"
        "(9223372036854775807,'wxid_fixture_end','tail','备注',NULL);"
        "WITH RECURSIVE numbers(x) AS (VALUES(1) UNION ALL SELECT x+1 FROM numbers WHERE x<190) "
        "INSERT INTO contact(rowid,username) SELECT x,printf('wxid_fixture_%03d',x) FROM numbers;"
        "CREATE TEMP TABLE contact(username TEXT,nick_name TEXT,remark TEXT,alias TEXT);"
        "PRAGMA query_only=1;BEGIN";
    expect(sqlite3_exec(memory, schema, nullptr, nullptr, nullptr) == SQLITE_OK, "synthetic schema and stable read snapshot");
    NSDictionary *scope = @{@"self_id":@"wxid_fixture_self", @"login_session_id":@"owned-login"};
    __block BOOL authorized = YES;
    __block NSUInteger queries = 0;
    WEALContactDirectoryCurrent current = ^BOOL(NSDictionary *expected) { return authorized && [expected isEqual:scope]; };
    WEALContactDirectoryQuery read = ^NSArray *(NSString *name, NSString *sql, NSArray *args, NSDictionary *expected) {
        expect([name isEqual:@"contact.db"] && [expected isEqual:scope], "query is bound to selected source and scope");
        queries++;
        return rows(memory, sql, args);
    };
    NSArray<NSDictionary *> *directory = wealReadContactDirectoryRows(scope, current, read);
    expect(queries == 2 && directory.count == 192, "all eligible rows across pages, without self and system account");
    expect([directory.firstObject isEqual:@{@"id":@"aa_fixture@chatroom", @"kind":@"group",
        @"nickname":@"假群 🌿", @"alias":@""}], "min rowid, Unicode, known-empty and unavailable label");
    expect([directory.lastObject isEqual:@{@"id":@"wxid_fixture_end", @"kind":@"private",
        @"nickname":@"tail", @"remark":@"备注"}], "full signed rowid reaches the last page");
    WEALContactDirectoryQuery endLogin = ^NSArray *(NSString *name, NSString *sql, NSArray *args, NSDictionary *expected) {
        NSArray *batch = read(name, sql, args, expected);
        authorized = NO;
        return batch;
    };
    expect(wealReadContactDirectoryRows(scope, current, endLogin) == nil, "ended login discards all results");
    NSUInteger before = queries;
    expect(wealReadContactDirectoryRows(scope, current, read) == nil && queries == before, "no query without authorization");
    authorized = YES;
    NSArray *empty = wealReadContactDirectoryRows(scope, current,
        ^NSArray *(NSString *name, NSString *sql, NSArray *args, NSDictionary *expected) {
            (void)name; (void)sql; (void)args; (void)expected; return @[];
        });
    expect(empty != nil && empty.count == 0, "empty completed snapshot can be distinguished from failed source");
    expect(wealReadContactDirectoryRows(scope, current,
        ^NSArray *(NSString *name, NSString *sql, NSArray *args, NSDictionary *expected) {
            (void)name; (void)sql; (void)args; (void)expected; return nil;
        }) == nil, "failed source does not return a partial directory");
    expect(wealReadContactDirectoryRows(scope, current,
        ^NSArray *(NSString *name, NSString *sql, NSArray *args, NSDictionary *expected) {
            (void)name; (void)sql; (void)args; (void)expected;
            return @[@[@1,@"wxid_fixture_same",@"Name",NSNull.null,NSNull.null],
                     @[@2,@"wxid_fixture_same",@"Another name",NSNull.null,NSNull.null]];
        }) == nil, "duplicate contact ID is rejected");
    expect(wealReadContactDirectoryRows(scope, current,
        ^NSArray *(NSString *name, NSString *sql, NSArray *args, NSDictionary *expected) {
            (void)name; (void)sql; (void)args; (void)expected;
            return @[@[@1,@"wxid_fixture_one",NSNull.null,NSNull.null,NSNull.null],
                     @[@1,@"wxid_fixture_two",NSNull.null,NSNull.null,NSNull.null]];
        }) == nil, "duplicate rowid is rejected");
    expect(wealReadContactDirectoryRows(scope, current,
        ^NSArray *(NSString *name, NSString *sql, NSArray *args, NSDictionary *expected) {
            (void)name; (void)sql; (void)args; (void)expected;
            return @[@[@1,@"wxid_fixture_one",[NSString stringWithFormat:@"%0513d",0],NSNull.null,NSNull.null]];
        }) == nil, "over-limit label does not yield a partial directory");
    expect(wealReadContactDirectoryRows(scope, current,
        ^NSArray *(NSString *name, NSString *sql, NSArray *args, NSDictionary *expected) {
            (void)name; (void)sql; (void)expected;
            int64_t last = args.count == 2 ? [args[0] longLongValue] : 0;
            NSMutableArray *batch = [NSMutableArray new];
            for (int64_t index = last + 1; index <= last + 128; index++)
                [batch addObject:@[@(index),[NSString stringWithFormat:@"wxid_fixture_%lld",(long long)index],
                    NSNull.null,NSNull.null,NSNull.null]];
            return batch;
        }) == nil, "more than 50,000 source rows never return a completed directory");
    std::printf("{\"checks\":%u,\"owned_sqlite_only\":true,\"wechat_loaded\":false}\n", checks);
    return 0;
} }
