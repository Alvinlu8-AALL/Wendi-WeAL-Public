#pragma once

// Versioned preparation contract, not proof of loading or login reuse.
#define WEAL_LOADING_POLICY "main-only-with-helper-library-validation-v1"

// Inspected from disk without dlopen. Prevent an older loader (which may run
// in every libwxld consumer) from being paired with the new helper policy.
#define WEAL_EMIT_LOADING_POLICY() \
    __attribute__((used, section("__TEXT,__weal_loading"))) \
    static const char weal_loading_policy[] = WEAL_LOADING_POLICY
