// Owned memory and system mutexes only. Never load or invoke WeChat code.
#import "../weal/native/macos/capture/native_contacts.mm"
#include "../weal/native/macos/capture/native_send_layout.h"
#include <cstdio>
#include <cstdlib>
#include <vector>

namespace {
using weal::outbound270390::Object;
constexpr uintptr_t fixtureBase = 0x100000000ULL;
uintptr_t fixtureRoot = 0;
NSDictionary *fixtureScope = nil;
bool loggedIn = true;
unsigned checks = 0, releases = 0;
std::vector<std::pair<uintptr_t, size_t>> regions;
void expect(bool value, const char *name) {
    if (!value) { std::fprintf(stderr, "FAILED: %s\n", name); std::exit(1); }
    ++checks;
}
template<class T> void own(T &value) { regions.emplace_back(reinterpret_cast<uintptr_t>(&value), sizeof(value)); }
void ownString(std::string &value) { regions.emplace_back(reinterpret_cast<uintptr_t>(value.data()), value.size() + 1); }
template<size_t Size> void stringAt(Object<Size> &object, size_t offset, const std::string &value) {
    std::memcpy(object.bytes.data() + offset, &value, sizeof(value));
}
void releaseFixture(Shared *value) {
    auto *references = reinterpret_cast<int64_t *>(value->owner + 8);
    expect(__atomic_fetch_sub(references, int64_t{1}, __ATOMIC_RELAXED) == 1, "service borrow balanced");
    ++releases;
}
}

int wealReadOwnCaptureBytes(void *, uint64_t address, void *output, size_t count) {
    for (const auto &region : regions) {
        if (address >= region.first && address - region.first <= region.second && count <= region.second - (address - region.first)) {
            std::memcpy(output, reinterpret_cast<const void *>(address), count); return 1;
        }
    }
    return 0;
}
bool wealWithNativeLogin(NSDictionary *scope, void (^operation)(uintptr_t, uintptr_t)) {
    if (!loggedIn || ![scope isEqual:fixtureScope]) return false;
    operation(fixtureBase, fixtureRoot); return true;
}

int main() { @autoreleasepool {
#if defined(__arm64__)
    fixtureScope = @{@"self_id":@"wxid_fixture_self", @"login_session_id":@"fixture-login"};
    for (const auto &version : profiles) {
        regions.clear(); releases = 0;
        ContactProfile profile = version;
        // Replace the sole native callable with an owned reference-count stub.
        profile.releaseShared = reinterpret_cast<uintptr_t>(&releaseFixture) - fixtureBase;
        Object<0x260> root; Object<0x380> login; Object<0xa0> registry;
        Object<0x38> serviceNode; Object<0x20> serviceOwner; Object<0x1a0> cache;
        Object<0x38> friendNode, groupNode, duplicateNode;
        Object<0x100> friendOwner, groupOwner, duplicateOwner;
        for (auto *object : {&friendNode, &groupNode, &duplicateNode}) own(*object);
        for (auto *object : {&friendOwner, &groupOwner, &duplicateOwner}) own(*object);
        own(root); own(login); own(registry); own(serviceNode); own(serviceOwner); own(cache);
        auto *registryMutex = reinterpret_cast<pthread_mutex_t *>(registry.bytes.data() + 0x30);
        auto *cacheMutex = reinterpret_cast<pthread_mutex_t *>(cache.bytes.data() + 0x130);
        expect(pthread_mutex_init(registryMutex, nullptr) == 0 && pthread_mutex_init(cacheMutex, nullptr) == 0, "owned cache mutexes");
        root.pointer(0x68, &login); login.table(fixtureBase, profile.loginTable); login.pointer(0x368, &registry);
        registry.pointer(0x80, &serviceNode); registry.set<size_t>(0x88, 1);
        serviceNode.pointer(0x28, &cache); serviceNode.pointer(0x30, &serviceOwner);
        cache.table(fixtureBase, profile.cacheTable); cache.pointer(0xa8, &friendNode); cache.set<size_t>(0xb0, 1);
        std::string friendID = "wxid_fixture_friend", groupID = "123456789@chatroom";
        std::string nickname = "合成好友😀", remark = "只用于本机模拟，非真实联系人", alias = "fixture_alias";
        std::string groupName = "合成群聊", duplicateName = "不应替换主目录", empty;
        for (auto *s : {&friendID, &groupID, &nickname, &remark, &alias, &groupName, &duplicateName, &empty}) ownString(*s);
        auto contact = [&](Object<0x38> &node, Object<0x100> &owner, const std::string &id,
                           const std::string &name, const std::string &note, const std::string &accountAlias) {
            stringAt(node, 0x10, id); owner.table(fixtureBase, profile.contactOwnerTable);
            node.set<uintptr_t>(0x28, reinterpret_cast<uintptr_t>(&owner) + 0x18); node.pointer(0x30, &owner);
            stringAt(owner, 0x18 + 8, id); stringAt(owner, 0x18 + 0x20, accountAlias);
            stringAt(owner, 0x18 + 0x60, note); stringAt(owner, 0x18 + 0xa8, name);
        };
        contact(friendNode, friendOwner, friendID, nickname, remark, alias);
        contact(groupNode, groupOwner, groupID, groupName, empty, empty);
        contact(duplicateNode, duplicateOwner, friendID, duplicateName, empty, empty);
        const uintptr_t sentinel = reinterpret_cast<uintptr_t>(&cache) + 0xc0;
        cache.pointer(0xc0, &duplicateNode); cache.pointer(0xc8, &groupNode); cache.set<size_t>(0xd0, 2);
        groupNode.set<uintptr_t>(0, sentinel); groupNode.pointer(8, &duplicateNode);
        duplicateNode.pointer(0, &groupNode); duplicateNode.set<uintptr_t>(8, sentinel);
        fixtureRoot = reinterpret_cast<uintptr_t>(&root);
        prepared.store(fixtureBase); preparedProfile.store(&profile);
        NSDictionary *result = wealNativeContacts(fixtureScope);
        NSArray *entries = result[@"entries"];
        expect([result[@"source"] isEqual:@"loaded_cache"] && ![result[@"complete"] boolValue], "cache never claims full address book");
        expect(entries.count == (profile.contactOwnerTable ? 2 : 1), "primary and supported LRU contacts deduplicate");
        NSDictionary *friendRow = nil, *groupRow = nil;
        for (NSDictionary *row in entries) {
            if ([row[@"id"] isEqual:@"wxid_fixture_friend"]) friendRow = row;
            if ([row[@"id"] isEqual:@"123456789@chatroom"]) groupRow = row;
        }
        expect([friendRow[@"kind"] isEqual:@"private"], "friend keeps exact routing identifier");
        if (profile.contactOwnerTable) {
            expect([friendRow[@"nickname"] isEqual:@"合成好友😀"] && [friendRow[@"remark"] isEqual:@"只用于本机模拟，非真实联系人"] &&
                [friendRow[@"alias"] isEqual:@"fixture_alias"], "copy Unicode labels and prefer primary entry");
            expect([groupRow[@"kind"] isEqual:@"group"] && [groupRow[@"nickname"] isEqual:@"合成群聊"] &&
                [groupRow[@"remark"] isEqual:@""], "group cache and known empty remark");
        } else expect(friendRow[@"nickname"] == nil, "legacy profile stays identifier only");
        expect(releases == 1, "one service reference released after copied directory");
        pthread_mutex_lock(cacheMutex);
        expect(wealNativeContacts(fixtureScope) == nil, "busy cache does not block application thread");
        pthread_mutex_unlock(cacheMutex);
        expect(releases == 2, "busy cache still releases service borrow");
        loggedIn = false;
        expect(wealNativeContacts(fixtureScope) == nil && releases == 2, "ended fixture login does not inspect directory");
        loggedIn = true;
        prepared.store(0); preparedProfile.store(nullptr);
        expect(pthread_mutex_destroy(registryMutex) == 0 && pthread_mutex_destroy(cacheMutex) == 0, "owned mutexes released");
    }
    std::printf("{\"checks\":%u,\"builds\":%zu,\"synthetic_only\":true,\"wechat_loaded\":false,\"real_contacts_read\":false}\n",
        checks, sizeof(profiles) / sizeof(*profiles));
#else
    std::printf("{\"supported\":false}\n");
#endif
    return 0;
} }
