#include "callsite.h"
#include <libkern/OSCacheControl.h>
#include <mach/mach.h>
#include <mach/mach_vm.h>
#include <cstring>
#include <limits>
#include <initializer_list>

namespace weal {
#if defined(__arm64__)
static bool readWord(uintptr_t address, uint32_t &word) {
    mach_vm_size_t copied = 0;
    return mach_vm_read_overwrite(mach_task_self(), address, sizeof(word),
        reinterpret_cast<mach_vm_address_t>(&word), &copied) == KERN_SUCCESS && copied == sizeof(word);
}

static bool linkInstruction(uintptr_t site, uintptr_t destination, uint32_t &word) {
    if ((site | destination) & 3) return false;
    if (site > INT64_MAX || destination > INT64_MAX) return false;
    int64_t distance = static_cast<int64_t>(destination) - static_cast<int64_t>(site);
    if (distance < -(1LL << 27) || distance >= (1LL << 27)) return false;
    word = 0x94000000U | (static_cast<uint32_t>(distance / 4) & 0x03ffffffU);
    return true;
}

static mach_vm_address_t branchIsland(uintptr_t site, uintptr_t replacement) {
    const auto pageSize = static_cast<uintptr_t>(vm_page_size);
    const uintptr_t page = site & ~(pageSize - 1);
    for (uintptr_t distance = pageSize; distance < (1U << 27); distance += pageSize) {
        for (int sign : {-1, 1}) {
            if ((sign < 0 && page < distance) || (sign > 0 && page > UINTPTR_MAX - distance)) continue;
            mach_vm_address_t address = sign < 0 ? page - distance : page + distance;
            uint32_t branch;
            if (!address || !linkInstruction(site, address, branch)) continue;
            // VM_FLAGS_FIXED fails on an occupied range. It never replaces a mapping.
            if (mach_vm_allocate(mach_task_self(), &address, pageSize, VM_FLAGS_FIXED) != KERN_SUCCESS) continue;
            const uint32_t code[] = {0x58000050, 0xd61f0200}; // ldr x16, +8; br x16
            std::memcpy(reinterpret_cast<void *>(address), code, sizeof(code));
            std::memcpy(reinterpret_cast<void *>(address + 8), &replacement, sizeof(replacement));
            sys_icache_invalidate(reinterpret_cast<void *>(address), 16);
            if (mach_vm_protect(mach_task_self(), address, pageSize, false, VM_PROT_READ | VM_PROT_EXECUTE) == KERN_SUCCESS)
                return address;
            mach_vm_deallocate(mach_task_self(), address, pageSize);
            return 0;
        }
    }
    return 0;
}
#endif

CallsiteResult replaceCall(uintptr_t site, uintptr_t original, uintptr_t replacement) {
#if defined(__arm64__)
    uint32_t expected = 0, present = 0;
    if (!site || !original || !replacement || !linkInstruction(site, original, expected)) return CallsiteResult::invalid;
    if (!readWord(site, present)) return CallsiteResult::unreadable;
    if (present != expected) return CallsiteResult::occupied;
    mach_vm_address_t region = site;
    mach_vm_size_t size = 0;
    vm_region_basic_info_data_64_t info = {};
    mach_msg_type_number_t count = VM_REGION_BASIC_INFO_COUNT_64;
    mach_port_t object = MACH_PORT_NULL;
    kern_return_t found = mach_vm_region(mach_task_self(), &region, &size, VM_REGION_BASIC_INFO_64,
        reinterpret_cast<vm_region_info_t>(&info), &count, &object);
    if (object != MACH_PORT_NULL) mach_port_deallocate(mach_task_self(), object);
    if (found != KERN_SUCCESS || region > site || size < 4 || site - region > size - 4 ||
        !(info.protection & VM_PROT_EXECUTE)) return CallsiteResult::invalid;
    mach_vm_address_t island = branchIsland(site, replacement);
    if (!island) return CallsiteResult::allocation;
    uint32_t branch = 0;
    if (!linkInstruction(site, island, branch)) {
        mach_vm_deallocate(mach_task_self(), island, vm_page_size);
        return CallsiteResult::invalid;
    }
    const auto pageSize = static_cast<uintptr_t>(vm_page_size);
    const auto page = site & ~(pageSize - 1);
    // Apple Silicon rejects a simultaneous writable/executable code page.
    // The caller must install before this source page starts executing.
    if (mach_vm_protect(mach_task_self(), page, pageSize, false,
                        (info.protection & ~VM_PROT_EXECUTE) | VM_PROT_WRITE | VM_PROT_COPY) != KERN_SUCCESS) {
        mach_vm_deallocate(mach_task_self(), island, pageSize);
        return CallsiteResult::protection;
    }
    bool replaced = __atomic_compare_exchange_n(reinterpret_cast<uint32_t *>(site), &expected, branch,
                                                false, __ATOMIC_SEQ_CST, __ATOMIC_SEQ_CST);
    sys_icache_invalidate(reinterpret_cast<void *>(site), sizeof(branch));
    kern_return_t restored = mach_vm_protect(mach_task_self(), page, pageSize, false, info.protection);
    if (!replaced) {
        mach_vm_deallocate(mach_task_self(), island, pageSize);
        return CallsiteResult::occupied;
    }
    // Retain the island after a published branch. A restoration failure is a
    // fatal startup error because the source page may no longer be executable.
    return restored == KERN_SUCCESS ? CallsiteResult::installed : CallsiteResult::protectionRestore;
#else
    (void)site; (void)original; (void)replacement;
    return CallsiteResult::unsupported;
#endif
}
}
