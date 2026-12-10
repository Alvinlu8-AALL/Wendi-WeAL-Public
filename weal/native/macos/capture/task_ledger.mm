#import "task_ledger.h"
#include <sqlite3.h>
#include <climits>

namespace {
NSData *encode(NSDictionary *object) {
    if (![object isKindOfClass:NSDictionary.class] || ![NSJSONSerialization isValidJSONObject:object]) return nil;
    NSData *bytes = [NSJSONSerialization dataWithJSONObject:object options:0 error:nullptr];
    return bytes.length && bytes.length <= 16384 ? bytes : nil;
}
bool bindText(sqlite3_stmt *statement, int index, NSString *value) {
    NSData *bytes = [value dataUsingEncoding:NSUTF8StringEncoding allowLossyConversion:NO];
    return bytes && bytes.length <= INT_MAX && sqlite3_bind_text(statement, index,
        static_cast<const char *>(bytes.bytes), static_cast<int>(bytes.length), SQLITE_TRANSIENT) == SQLITE_OK;
}
}

@implementation WEALTaskLedger {
    sqlite3 *_db;
    BOOL _healthy;
}
- (instancetype)init {
    if (!(self = [super init])) return nil;
    // SQLite's empty filename creates an OS-private temporary file which it
    // deletes on close. No user-supplied path, account name or body is a name.
    if (sqlite3_open_v2("", &_db, SQLITE_OPEN_READWRITE | SQLITE_OPEN_CREATE | SQLITE_OPEN_FULLMUTEX, nullptr) != SQLITE_OK)
        return nil;
    sqlite3_limit(_db, SQLITE_LIMIT_LENGTH, 32768);
    sqlite3_limit(_db, SQLITE_LIMIT_SQL_LENGTH, 16384);
    const char *schema =
        "PRAGMA page_size=4096; PRAGMA max_page_count=131072;"
        "PRAGMA temp_store=FILE; PRAGMA cache_size=-1024; PRAGMA mmap_size=0;"
        "PRAGMA journal_mode=MEMORY; PRAGMA synchronous=OFF;"
        "CREATE TABLE tasks(sequence INTEGER PRIMARY KEY AUTOINCREMENT, task TEXT UNIQUE NOT NULL,"
        "chat TEXT NOT NULL, payload BLOB NOT NULL, native TEXT, server TEXT);"
        "CREATE INDEX native_owner ON tasks(chat,native);"
        "CREATE INDEX server_owner ON tasks(chat,server);";
    _healthy = sqlite3_exec(_db, schema, nullptr, nullptr, nullptr) == SQLITE_OK;
    return _healthy ? self : nil;
}
- (void)dealloc { if (_db) sqlite3_close_v2(_db); }
- (BOOL)healthy { @synchronized (self) { return _healthy; } }
- (NSDictionary *)task:(NSString *)taskID {
    @synchronized (self) {
        if (!_healthy || ![taskID isKindOfClass:NSString.class]) return nil;
        sqlite3_stmt *query = nullptr;
        int status = sqlite3_prepare_v2(_db, "SELECT sequence,payload FROM tasks WHERE task=?", -1, &query, nullptr);
        if (status == SQLITE_OK && bindText(query, 1, taskID)) status = sqlite3_step(query);
        else status = SQLITE_ERROR;
        NSMutableDictionary *result = nil;
        if (status == SQLITE_ROW) {
            const void *data = sqlite3_column_blob(query, 1);
            int length = sqlite3_column_bytes(query, 1);
            id decoded = data && length > 0 && length <= 16384 ? [NSJSONSerialization JSONObjectWithData:
                [NSData dataWithBytes:data length:static_cast<NSUInteger>(length)] options:0 error:nullptr] : nil;
            if ([decoded isKindOfClass:NSDictionary.class]) {
                result = [decoded mutableCopy];
                result[@"sequence"] = @(sqlite3_column_int64(query, 0));
                if (![result[@"binding"][@"task_id"] isEqual:taskID]) { result = nil; _healthy = NO; }
            } else _healthy = NO;
        } else if (status != SQLITE_DONE) _healthy = NO;
        sqlite3_finalize(query);
        return result;
    }
}
- (BOOL)reserve:(NSString *)taskID binding:(NSDictionary *)binding {
    @synchronized (self) {
        NSData *payload = encode(@{@"binding":binding ?: @{}});
        NSString *chat = binding[@"conversation_id"];
        if (!_healthy || !payload || ![binding[@"task_id"] isEqual:taskID] || ![chat isKindOfClass:NSString.class]) return NO;
        sqlite3_stmt *insert = nullptr;
        int status = sqlite3_prepare_v2(_db, "INSERT INTO tasks(task,chat,payload) VALUES(?,?,?)", -1, &insert, nullptr);
        if (status == SQLITE_OK && bindText(insert, 1, taskID) && bindText(insert, 2, chat) &&
            sqlite3_bind_blob(insert, 3, payload.bytes, static_cast<int>(payload.length), SQLITE_TRANSIENT) == SQLITE_OK)
            status = sqlite3_step(insert);
        else status = SQLITE_ERROR;
        sqlite3_finalize(insert);
        // A duplicate is refused, never replaced. I/O failure disables sends.
        if (status != SQLITE_DONE && status != SQLITE_CONSTRAINT) _healthy = NO;
        return status == SQLITE_DONE;
    }
}
- (BOOL)store:(NSDictionary *)task {
    @synchronized (self) {
        NSString *taskID = task[@"binding"][@"task_id"];
        NSDictionary *prior = [self task:taskID];
        if (!_healthy || !prior || ![prior[@"binding"] isEqual:task[@"binding"]]) return NO;
        NSMutableDictionary *owned = [task mutableCopy];
        [owned removeObjectForKey:@"sequence"];
        NSData *payload = encode(owned);
        if (!payload) { _healthy = NO; return NO; }
        NSDictionary *receipt = task[@"receipt"];
        sqlite3_stmt *update = nullptr;
        int status = sqlite3_prepare_v2(_db, "UPDATE tasks SET payload=?,native=?,server=? WHERE task=?", -1, &update, nullptr);
        bool valid = status == SQLITE_OK && sqlite3_bind_blob(update, 1, payload.bytes,
            static_cast<int>(payload.length), SQLITE_TRANSIENT) == SQLITE_OK && bindText(update, 4, taskID);
        for (int index = 2; valid && index <= 3; ++index) {
            NSString *value = receipt[index == 2 ? @"native_id" : @"server_id"];
            valid = value ? bindText(update, index, value) : sqlite3_bind_null(update, index) == SQLITE_OK;
        }
        status = valid ? sqlite3_step(update) : SQLITE_ERROR;
        if (status != SQLITE_DONE || sqlite3_changes(_db) != 1) _healthy = NO;
        sqlite3_finalize(update);
        return _healthy;
    }
}
- (BOOL)hasOtherNativeID:(NSString *)nativeID serverID:(NSString *)serverID
                  chat:(NSString *)chat excluding:(NSString *)taskID {
    @synchronized (self) {
        if (!_healthy) return YES;
        sqlite3_stmt *query = nullptr;
        int status = sqlite3_prepare_v2(_db,
            "SELECT 1 FROM tasks WHERE chat=? AND task<>? AND (native=? OR server=?) LIMIT 1", -1, &query, nullptr);
        if (status == SQLITE_OK && bindText(query, 1, chat) && bindText(query, 2, taskID) &&
            bindText(query, 3, nativeID) && (serverID ? bindText(query, 4, serverID) : sqlite3_bind_null(query, 4) == SQLITE_OK))
            status = sqlite3_step(query);
        else status = SQLITE_ERROR;
        if (status != SQLITE_ROW && status != SQLITE_DONE) _healthy = NO;
        sqlite3_finalize(query);
        return !_healthy || status == SQLITE_ROW;
    }
}
@end
