#pragma once
#include <cstdint>

namespace weal {
// Windows public observed_type baseline, projected into storage-only records.
constexpr bool sentMessageType(uint32_t type) {
    switch (type) {
        case 1: case 3: case 34: case 37: case 42: case 43: case 47:
        case 48: case 49: case 50: case 62: case 10000: case 10002: return true;
        default: return false;
    }
}
}
