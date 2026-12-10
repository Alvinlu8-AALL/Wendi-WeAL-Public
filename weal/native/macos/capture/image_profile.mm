#import "image_profile.h"
#import "network_capture.h"
#include <CommonCrypto/CommonDigest.h>
#include <fcntl.h>
#include <mach/mach.h>
#include <mach/mach_vm.h>
#include <mach-o/dyld.h>
#include <mach-o/fat.h>
#include <mach-o/loader.h>
#include <libkern/OSByteOrder.h>
#include <sys/stat.h>
#include <unistd.h>
#include <array>
#include <cstring>
#include <mutex>
#include <algorithm>

#include "../image-identities.h"
WEAL_EMIT_IMAGE_IDENTITIES();

namespace {
#if defined(__arm64__)
const weal::capture::Profile *headerProfile(const mach_header *raw) {
    auto *header = reinterpret_cast<const mach_header_64 *>(raw);
    if (header->magic != MH_MAGIC_64 || header->cputype != CPU_TYPE_ARM64 || header->cpusubtype != 0 ||
        header->ncmds > 8192 || header->sizeofcmds > 16 * 1024 * 1024) return nullptr;
    const auto *cursor = reinterpret_cast<const uint8_t *>(header + 1);
    const auto *end = cursor + header->sizeofcmds;
    const weal::capture::Profile *matched = nullptr;
    for (uint32_t i = 0; i < header->ncmds; ++i) {
        if (static_cast<size_t>(end - cursor) < sizeof(load_command)) return nullptr;
        const auto *cmd = reinterpret_cast<const load_command *>(cursor);
        if (cmd->cmdsize < sizeof(load_command) || cmd->cmdsize > end - cursor) return nullptr;
        if (cmd->cmd == LC_UUID) {
            if (matched || cmd->cmdsize != sizeof(uuid_command)) return nullptr;
            auto *uuid = reinterpret_cast<const uuid_command *>(cmd);
            for (const auto &profile : weal::capture::profiles)
                if (!std::memcmp(uuid->uuid, profile.uuid.data(), profile.uuid.size())) matched = &profile;
            if (!matched) return nullptr;
        }
        cursor += cmd->cmdsize;
    }
    return cursor == end ? matched : nullptr;
}

bool expectedFile(const char *path, const char *expectedHash) {
    int fd = open(path, O_RDONLY | O_CLOEXEC);
    if (fd < 0) return false;
    struct Closer { int fd; ~Closer() { close(fd); } } closer{fd};
    struct stat before = {}, after = {};
    if (fstat(fd, &before) || !S_ISREG(before.st_mode)) return false;
    uint32_t words[2];
    if (pread(fd, words, sizeof(words), 0) != sizeof(words) || OSSwapBigToHostInt32(words[0]) != FAT_MAGIC) return false;
    uint32_t count = OSSwapBigToHostInt32(words[1]);
    if (!count || count > 64) return false;
    uint64_t offset = 0, length = 0;
    for (uint32_t i = 0; i < count; ++i) {
        fat_arch arch;
        if (pread(fd, &arch, sizeof(arch), sizeof(fat_header) + i * sizeof(arch)) != sizeof(arch)) return false;
        if (OSSwapBigToHostInt32(arch.cputype) != CPU_TYPE_ARM64 || OSSwapBigToHostInt32(arch.cpusubtype) != 0) continue;
        if (length) return false;
        offset = OSSwapBigToHostInt32(arch.offset);
        length = OSSwapBigToHostInt32(arch.size);
    }
    if (!length || offset > static_cast<uint64_t>(before.st_size) ||
        length > static_cast<uint64_t>(before.st_size) - offset) return false;
    CC_SHA256_CTX sha;
    CC_SHA256_Init(&sha);
    std::array<uint8_t, 65536> bytes;
    for (uint64_t done = 0; done < length;) {
        size_t amount = static_cast<size_t>(std::min<uint64_t>(bytes.size(), length - done));
        if (pread(fd, bytes.data(), amount, offset + done) != static_cast<ssize_t>(amount)) return false;
        CC_SHA256_Update(&sha, bytes.data(), static_cast<CC_LONG>(amount));
        done += amount;
    }
    std::array<uint8_t, 32> digest;
    CC_SHA256_Final(digest.data(), &sha);
    constexpr char hex[] = "0123456789abcdef";
    for (size_t i = 0; i < digest.size(); ++i)
        if (hex[digest[i] >> 4] != expectedHash[i * 2] || hex[digest[i] & 15] != expectedHash[i * 2 + 1]) return false;
    return !fstat(fd, &after) && before.st_size == after.st_size &&
        before.st_mtimespec.tv_sec == after.st_mtimespec.tv_sec &&
        before.st_mtimespec.tv_nsec == after.st_mtimespec.tv_nsec &&
        before.st_ctimespec.tv_sec == after.st_ctimespec.tv_sec &&
        before.st_ctimespec.tv_nsec == after.st_ctimespec.tv_nsec;
}

#endif
}

bool wealResolveCaptureImage(const mach_header *selected, const char *path, WEALCaptureImage &image) {
#if defined(__arm64__)
    if (!selected || !path) return false;
    const auto *profile = headerProfile(selected);
    if (!profile || !expectedFile(path, profile->receive->sliceHash)) return false;
    uintptr_t address = reinterpret_cast<uintptr_t>(selected);
    std::array<uint32_t, 3> entry, site, getter, account;
    if (!wealReadOwnCaptureBytes(nullptr, address + profile->finalizer, entry.data(), sizeof(entry)) ||
        !wealReadOwnCaptureBytes(nullptr, address + profile->networkCall - 8, site.data(), sizeof(site)) ||
        !wealReadOwnCaptureBytes(nullptr, address + profile->contextGetter, getter.data(), sizeof(getter)) ||
        !wealReadOwnCaptureBytes(nullptr, address + profile->accountAccessor, account.data(), sizeof(account)) ||
        entry != profile->finalizerPrefix || site != profile->callPrefix ||
        getter != profile->getterPrefix || account != profile->accountPrefix) return false;
    image = {address, address + profile->networkCall, address + profile->finalizer,
             address + profile->contextGetter, address + profile->contextVtable,
             address + profile->accountAccessor, profile};
    return true;
#else
    (void)selected; (void)path; (void)image;
    return false;
#endif
}

bool wealFindCaptureImage(WEALCaptureImage &image) {
#if defined(__arm64__)
    const mach_header *selected = nullptr;
    const char *path = nullptr;
    for (uint32_t i = 0; i < _dyld_image_count(); ++i) {
        const mach_header *header = _dyld_get_image_header(i);
        if (!header || !headerProfile(header)) continue;
        if (selected) return false;
        selected = header;
        path = _dyld_get_image_name(i);
    }
    return wealResolveCaptureImage(selected, path, image);
#else
    (void)image;
    return false;
#endif
}
