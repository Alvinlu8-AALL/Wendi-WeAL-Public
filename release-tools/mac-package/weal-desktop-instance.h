#pragma once
#import <Foundation/Foundation.h>
#import <Security/Security.h>
#import <libproc.h>
#import <sys/proc.h>

#define WEAL_WECHAT_REQUIREMENT CFSTR("anchor apple generic and identifier \"com.tencent.xinWeChat\" and certificate leaf[subject.OU] = \"5A4RE8SF68\"")

static inline BOOL wealProcessMatchesSignature(pid_t pid, CFStringRef requirementText) {
    SecCodeRef code = NULL;
    SecRequirementRef requirement = NULL;
    NSDictionary *attrs = @{(__bridge NSString *)kSecGuestAttributePid: @(pid)};
    OSStatus rc = SecCodeCopyGuestWithAttributes(NULL, (__bridge CFDictionaryRef)attrs, kSecCSDefaultFlags, &code);
    if (rc == errSecSuccess)
        rc = SecRequirementCreateWithString(requirementText, kSecCSDefaultFlags, &requirement);
    if (rc == errSecSuccess) rc = SecCodeCheckValidity(code, kSecCSDefaultFlags, requirement);
    if (requirement) CFRelease(requirement);
    if (code) CFRelease(code);
    return rc == errSecSuccess;
}

// Kernel metadata only. Zero means gone, a zombie, or the OS denied the query.
static inline uint64_t wealProcessStartMicros(pid_t pid) {
    struct proc_bsdinfo info;  // Read fields only after proc_pidinfo returns the entire structure.
    if (pid < 2 || proc_pidinfo(pid, PROC_PIDTBSDINFO, 0, &info, sizeof(info)) != sizeof(info) ||
        info.pbi_pid != (uint32_t)pid || info.pbi_status == SZOMB || !info.pbi_start_tvsec ||
        info.pbi_start_tvsec > (UINT64_MAX - 999999) / 1000000 || info.pbi_start_tvusec >= 1000000)
        return 0;
    return info.pbi_start_tvsec * 1000000 + info.pbi_start_tvusec;
}

static inline BOOL wealProcessMatchesInstance(pid_t pid, uint64_t start, CFStringRef requirement) {
    return start && wealProcessStartMicros(pid) == start && wealProcessMatchesSignature(pid, requirement) &&
        wealProcessStartMicros(pid) == start;
}
