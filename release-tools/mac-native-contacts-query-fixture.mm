// An owned Runtime table and owned byte ranges only. Never bind a vendor image.
#include "../weal/native/macos/capture/native_contacts_query.mm"
#include <cassert>
#include <cstdio>
#include <string>
#include <vector>

namespace {
struct Row { std::string identifier, nickname, remark, alias; int32_t localType = 1, deleted = 0; uint32_t flag = 0; };
struct Region { uintptr_t start; size_t length; };
struct Table {
    std::array<uintptr_t, 4> object{};
    std::vector<Row> rows;
    size_t failStep = SIZE_MAX, eof = 0;
    bool failPrepare = false;
};
struct Cursor { size_t table = 0, index = 0, steps = 0; bool ready = false, read = false; };
struct Counts { unsigned managers = 0, owners = 0, opens = 0, closes = 0, selectLists = 0, selectDrops = 0,
    rowLists = 0, rowDrops = 0, tableLists = 0, tableDrops = 0, selects = 0, selectDestroys = 0, resets = 0,
    rows = 0, rowDestroys = 0, schedules = 0, completions = 0; };

unsigned checks = 0;
bool fixtureCurrent = true, fixtureAvailable = true;
size_t endAfterRows = SIZE_MAX;
NSDictionary *scope;
std::array<uintptr_t, 50> managerObject{};
std::array<uintptr_t, 2> storeObject{};
std::array<uintptr_t, 18> dataObject{};
std::array<Table, 2> fixtureTables;
std::vector<Region> stableRegions, projectionRegions;
Counts counts;
unsigned businessReads = 0, businessDrops = 0;
bool businessMissing = false, businessMismatch = false, endAfterBusiness = false;

void expect(bool ok, const char *label) {
    ++checks;
    if (!ok) { std::fprintf(stderr, "%s\n", label); std::abort(); }
}

template<class T> Region region(const T &object) { return {reinterpret_cast<uintptr_t>(&object), sizeof(object)}; }
template<class T, class Buffer> T get(const Buffer *buffer, size_t offset = 0) {
    T value{};
    std::memcpy(&value, buffer->bytes + offset, sizeof(value));
    return value;
}
template<class T, class Buffer> void put(Buffer *buffer, size_t offset, T value) {
    std::memcpy(buffer->bytes + offset, &value, sizeof(value));
}

void putString(Contact &value, size_t offset, const std::string &text) {
    auto *slot = value.bytes + offset;
    if (text.size() <= 22) {
        std::memcpy(slot, text.data(), text.size());
        slot[23] = static_cast<uint8_t>(text.size());
    } else {
        put(&value, offset, reinterpret_cast<uintptr_t>(text.c_str()));
        put(&value, offset + 8, static_cast<uint64_t>(text.size()));
        put(&value, offset + 16, (1ULL << 63) | (text.size() + 1));
        projectionRegions.push_back({reinterpret_cast<uintptr_t>(text.c_str()), text.size() + 1});
    }
}

Shared ownedManager(uintptr_t registry) {
    assert(registry == 7 && fixtureCurrent);
    ++counts.managers;
    Shared manager;
    manager.object = reinterpret_cast<uintptr_t>(managerObject.data());
    manager.owner = 11;
    return manager;
}
void ownedRelease(Shared *manager) { assert(manager->owner == 11); ++counts.owners; }
Handle ownedHandle(uintptr_t database) {
    assert(database == 100 || database == 101);
    ++counts.opens;
    Handle object{};
    put(&object, 0, Cursor{database - 100});
    return object;
}
void handleDestroy(Handle *handle) {
    assert(!get<Cursor>(handle).ready);
    ++counts.closes;
}
uintptr_t properties() { return 17; }
void selectProperties(PropertyList *list, uintptr_t value) {
    assert(value == 17);
    put(list, 8, uintptr_t{19});
    ++counts.selectLists;
}
void selectPropertiesDestroy(PropertyList *list) { assert(get<uintptr_t>(list, 8) == 19); ++counts.selectDrops; }
void rowProperties(PropertyList *list, uintptr_t value) {
    assert(value == 17);
    put(list, 8, uintptr_t{23});
    ++counts.rowLists;
}
void rowPropertiesDestroy(PropertyList *list) { assert(get<uintptr_t>(list, 8) == 23); ++counts.rowDrops; }
void tables(PropertyList *list, uintptr_t value) {
    assert(value == reinterpret_cast<uintptr_t>(fixtureTables[0].object.data()) ||
           value == reinterpret_cast<uintptr_t>(fixtureTables[1].object.data()));
    put(list, 8, value);
    ++counts.tableLists;
}
void tablesDestroy(PropertyList *list) { assert(get<uintptr_t>(list, 8)); ++counts.tableDrops; }
void constructSelect(Select *select) { put(select, 0, uintptr_t{29}); ++counts.selects; }
void destroySelect(Select *select) { assert(get<uintptr_t>(select) == 29); ++counts.selectDestroys; }
Select *selectFrom(Select *statement, PropertyList *tableNames) {
    assert(get<uintptr_t>(statement) == 29);
    put(statement, 8, get<uintptr_t>(tableNames, 8));
    return statement;
}
Select *selectColumns(Select *statement, PropertyList *fields) {
    assert(get<uintptr_t>(statement, 8) && get<uintptr_t>(fields, 8) == 19);
    put(statement, 16, uintptr_t{31});
    return statement;
}
bool prepareQuery(Handle *handle, Select *statement) {
    Cursor cursor = get<Cursor>(handle);
    assert(get<uintptr_t>(statement, 16) == 31 && !cursor.ready &&
        get<uintptr_t>(statement, 8) == reinterpret_cast<uintptr_t>(fixtureTables[cursor.table].object.data()));
    if (fixtureTables[cursor.table].failPrepare) return false;
    cursor.ready = true;
    put(handle, 0, cursor);
    return true;
}
bool stepQuery(Handle *handle) {
    Cursor cursor = get<Cursor>(handle);
    assert(cursor.ready);
    auto &table = fixtureTables[cursor.table];
    if (cursor.steps++ == table.failStep) return false;
    if (cursor.read) ++cursor.index;
    cursor.read = false;
    put(handle, 0, cursor);
    return true;
}
bool queryDone(Handle *handle) {
    Cursor cursor = get<Cursor>(handle);
    auto &table = fixtureTables[cursor.table];
    if (cursor.index < table.rows.size()) return false;
    ++table.eof;
    return true;
}
void queryReset(Handle *handle) {
    Cursor cursor = get<Cursor>(handle);
    assert(cursor.ready);
    cursor.ready = false;
    put(handle, 0, cursor);
    ++counts.resets;
}
Contact fixtureRow(Handle *handle, PropertyList *fields) {
    Cursor cursor = get<Cursor>(handle);
    assert(cursor.ready && !cursor.read && get<uintptr_t>(fields, 8) == 23 && projectionRegions.empty());
    auto &selected = fixtureTables[cursor.table].rows.at(cursor.index);
    Contact contact{};
    projectionRegions.push_back(region(contact));
    putString(contact, 8, selected.identifier);
    putString(contact, 0xa8, selected.nickname);
    putString(contact, 0x60, selected.remark);
    putString(contact, 0x20, selected.alias);
    put(&contact, 4, selected.localType);
    put(&contact, 0x50, selected.deleted);
    put(&contact, 0x54, selected.flag);
    cursor.read = true;
    put(handle, 0, cursor);
    if (++counts.rows == endAfterRows) fixtureCurrent = false;
    return contact;
}
void rowDestroy(Contact *contact) {
    assert(projectionRegions.front().start == reinterpret_cast<uintptr_t>(contact));
    projectionRegions.clear();
    ++counts.rowDestroys;
}
Business ownedBusiness(uintptr_t data, const std::string *username) {
    assert(data == reinterpret_cast<uintptr_t>(dataObject.data()) && *username == "gh_fixture");
    ++businessReads;
    Business value{};
    if (businessMissing) return value;
    projectionRegions.push_back(region(value));
    value.bytes[0] = 1;
    const char *name = businessMismatch ? "gh_mismatch" : "gh_fixture";
    std::memcpy(value.bytes + 16, name, std::strlen(name));
    value.bytes[16 + 23] = std::strlen(name);
    put(&value, 8 + 0x20, int32_t{1});
    if (endAfterBusiness) fixtureCurrent = false;
    return value;
}
void dropBusiness(void *value) {
    assert(projectionRegions.front().start + 8 == reinterpret_cast<uintptr_t>(value));
    projectionRegions.clear(); ++businessDrops;
}

void resetFixture() {
    counts = {};
    fixtureCurrent = fixtureAvailable = true;
    businessReads = businessDrops = 0;
    businessMissing = businessMismatch = endAfterBusiness = false;
    endAfterRows = SIZE_MAX;
    stableRegions = {region(managerObject), region(storeObject), region(dataObject)};
    projectionRegions.clear();
    managerObject[0x188 / sizeof(uintptr_t)] = reinterpret_cast<uintptr_t>(storeObject.data());
    storeObject[1] = reinterpret_cast<uintptr_t>(dataObject.data());
    for (size_t index = 0; index < fixtureTables.size(); ++index) {
        Table &table = fixtureTables[index];
        table = {};
        table.object[3] = 100 + index;
        dataObject[0x80 / sizeof(uintptr_t) + index] = reinterpret_cast<uintptr_t>(table.object.data());
        stableRegions.push_back(region(table.object));
    }
    fixtureTables[0].rows = {{"wxid_self","owned self","",""}, {"wxid_fixture_alpha","主昵称 🌿","主备注","主别名"},
        {"fixture_room@chatroom","群名称","",""}, {"gh_fixture","服务号","","",3,0,4}};
    fixtureTables[1].rows = {{"wxid_fixture_alpha","secondary duplicate","must not replace",""},
        {"wxid_fixture_second","fixture nickname long enough to use separate owned storage","次备注","次别名"}};
}

void checkClean(unsigned tablesOpened, unsigned resets, unsigned readRows) {
    expect(counts.managers == 1 && counts.owners == 1, "manager owner released once");
    expect(counts.opens == tablesOpened && counts.closes == tablesOpened && counts.resets == resets,
        "handle opened, reset when prepared, and destroyed exactly once");
    expect(counts.selectLists == tablesOpened && counts.selectDrops == tablesOpened &&
        counts.rowLists == tablesOpened && counts.rowDrops == tablesOpened &&
        counts.tableLists == tablesOpened && counts.tableDrops == tablesOpened &&
        counts.selects == tablesOpened && counts.selectDestroys == tablesOpened, "all statement objects destroyed exactly once");
    expect(counts.rows == readRows && counts.rowDestroys == readRows && projectionRegions.empty(), "each returned row is destroyed");
}
}

@implementation WEALNativeAccountContext
- (uintptr_t)imageBase { return 0; }
- (uintptr_t)root { return 0; }
- (uintptr_t)loginContext { return 0; }
- (uintptr_t)serviceRegistry { return 7; }
- (NSDictionary *)scope { return scope; }
- (BOOL)isCurrent { return fixtureCurrent; }
@end

int wealReadOwnCaptureBytes(void *, uint64_t address, void *output, size_t length) {
    for (const auto *regions : {&stableRegions, &projectionRegions}) for (const auto &allowed : *regions) {
        if (address < allowed.start || address - allowed.start > allowed.length ||
            length > allowed.length - (address - allowed.start)) continue;
        std::memcpy(output, reinterpret_cast<const void *>(address), length);
        return 1;
    }
    return 0;
}
bool wealNativeMessageStoreAvailable(void) { return fixtureAvailable; }
bool wealScheduleNativeAccountJob(NSDictionary *selected, WEALNativeAccountJob job,
                                  WEALNativeAccountJobCompletion completion) {
    ++counts.schedules;
    if (!fixtureCurrent || ![selected isEqual:scope]) return false;
    id result = job([WEALNativeAccountContext new]);
    ++counts.completions;
    completion(fixtureCurrent ? result : nil, fixtureCurrent ? nil : @"owned scope ended");
    return true;
}

int main() { @autoreleasepool {
    scope = @{@"self_id":@"wxid_self", @"login_session_id":@"owned-login", @"desktop_instance":@{@"pid":@47, @"started_us":@1000}};
    runtime = {0x100000000, ownedManager, ownedRelease, ownedHandle, handleDestroy, properties,
        selectProperties, selectPropertiesDestroy, rowProperties, rowPropertiesDestroy, tables, tablesDestroy,
        constructSelect, destroySelect, selectFrom, selectColumns, prepareQuery, stepQuery, queryDone, queryReset,
        fixtureRow, rowDestroy, ownedBusiness, dropBusiness};
    prepared.store(true);
    __block NSDictionary *answer = nil;
    __block NSString *failure = nil;
    WEALNativeAccountJobCompletion completed = ^(id result, NSString *error) { answer = result; failure = error; };

    resetFixture();
    expect(wealReadNativeContactDirectory(scope, completed), "owned directory job accepted");
    expect(counts.completions == 1 && [answer[@"scope"] isEqual:scope] && [answer[@"complete"] isEqual:@YES] &&
        [answer[@"source"] isEqual:@"native_local_database"], "both EOFs release the scoped complete result");
    NSMutableArray *labels = [NSMutableArray new];
    for (NSDictionary *entry in answer[@"entries"]) {
        NSMutableDictionary *label = [entry mutableCopy]; [label removeObjectForKey:@"relation"]; [labels addObject:label];
    }
    expect([labels isEqual:@[
        @{@"id":@"fixture_room@chatroom",@"kind":@"group",@"nickname":@"群名称",@"remark":@"",@"alias":@""},
        @{@"id":@"gh_fixture",@"kind":@"other",@"nickname":@"服务号",@"remark":@"",@"alias":@""},
        @{@"id":@"wxid_fixture_alpha",@"kind":@"private",@"nickname":@"主昵称 🌿",@"remark":@"主备注",@"alias":@"主别名"},
        @{@"id":@"wxid_fixture_second",@"kind":@"private",@"nickname":@"fixture nickname long enough to use separate owned storage",
          @"remark":@"次备注",@"alias":@"次别名"}
    ]], "main-table names win, secondary rows still appear, boxed UTF-8 field offsets are exact");
    expect([answer[@"entries"][1][@"relation"] isEqual:@{@"local_type":@3,@"delete_flag":@0,@"contact_flag":@4,
        @"has_alias":@NO,@"business_type":@1}] && businessReads == 1 && businessDrops == 1,
        "real relation offsets and same-store business type copied, native result released");
    expect([answer[@"entries"][2][@"relation"] isEqual:@{@"local_type":@1,@"delete_flag":@0,@"contact_flag":@0,
        @"has_alias":@YES}], "routing to a private chat does not fabricate friend relation values");
    expect(fixtureTables[0].eof == 1 && fixtureTables[1].eof == 1, "both tables reach EOF exactly once");
    checkClean(2, 2, 6);

    resetFixture(); businessMissing = true;
    expect(wealReadNativeContactDirectory(scope, completed) && answer &&
        !answer[@"entries"][1][@"relation"][@"business_type"] && businessReads == 1 && businessDrops == 0,
        "missing business row remains unknown without destroying absent storage");
    resetFixture(); businessMismatch = true;
    expect(wealReadNativeContactDirectory(scope, completed) && !answer && businessDrops == 1,
        "business identity mismatch cannot classify another account");
    resetFixture(); endAfterBusiness = true;
    expect(wealReadNativeContactDirectory(scope, completed) && !answer && businessDrops == 1,
        "login ending during business lookup discards the directory and frees its result");
    resetFixture(); fixtureTables[0].rows[1].deleted = 7; fixtureTables[0].rows[1].flag = 0x80000008U;
    fixtureTables[0].rows[1].localType = -1;
    expect(wealReadNativeContactDirectory(scope, completed) &&
        [answer[@"entries"][2][@"relation"] isEqual:@{@"local_type":@(-1),@"delete_flag":@7,
        @"contact_flag":@(0x80000008U),@"has_alias":@YES}], "signed relation and unsigned flag widths are preserved");

    resetFixture(); fixtureTables[1].failStep = 1;
    expect(wealReadNativeContactDirectory(scope, completed) && !answer && fixtureTables[0].eof == 1 &&
        fixtureTables[1].eof == 0, "a secondary step failure cannot expose a partial or complete directory");
    checkClean(2, 2, 5);

    resetFixture(); fixtureTables[0].failPrepare = true;
    expect(wealReadNativeContactDirectory(scope, completed) && !answer, "prepare failure cannot expose a directory");
    checkClean(1, 0, 0);

    resetFixture(); endAfterRows = 1;
    expect(wealReadNativeContactDirectory(scope, completed) && !answer && failure && counts.completions == 1,
        "login ending mid-read discards rows");
    checkClean(1, 1, 1);

    resetFixture(); fixtureTables[0].rows.assign(50001, Row{"wxid_self", "", "", ""});
    expect(wealReadNativeContactDirectory(scope, completed) && !answer && fixtureTables[0].eof == 0,
        "more than fifty thousand source rows fails without completeness");
    checkClean(1, 1, 50000);

    resetFixture(); fixtureTables[0].rows.clear();
    for (size_t i = 0; i < 20001; ++i) fixtureTables[0].rows.push_back({"wxid_fixture_" + std::to_string(i),"","",""});
    expect(wealReadNativeContactDirectory(scope, completed) && !answer && fixtureTables[0].eof == 0,
        "more than twenty thousand distinct entries fails without completeness");
    checkClean(1, 1, 20001);

    resetFixture(); fixtureAvailable = false;
    expect(!wealReadNativeContactDirectory(scope, completed) && counts.schedules == 0 && counts.opens == 0,
        "unavailable scheduler cannot start directory work");
    std::printf("{\"checks\":%u,\"owned_runtime\":true,\"wechat_loaded\":false,\"real_contacts_read\":0}\n", checks);
    return 0;
} }
