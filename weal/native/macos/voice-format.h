#pragma once
#import <Foundation/Foundation.h>
#include <cstring>

// Container completeness only. Actual audio decoding happens in the separate
// WeAL codec process, never on the client's message-construction thread.
inline NSString *wealVoiceContainer(NSData *data) {
    if (![data isKindOfClass:NSData.class] || data.length > 262144) return nil;
    const auto *bytes = static_cast<const uint8_t *>(data.bytes);
    size_t count = data.length, offset = 0, packets = 0;
    bool tencent = count >= 10 && bytes[0] == 2 && !std::memcmp(bytes + 1, "#!SILK_V3", 9);
    bool standard = count >= 9 && !std::memcmp(bytes, "#!SILK_V3", 9);
    if (tencent || standard) {
        offset = tencent ? 10 : 9;
        bool terminal = false;
        while (offset < count) {
            if (count - offset < 2) return nil;
            uint16_t size = uint16_t(bytes[offset]) | (uint16_t(bytes[offset + 1]) << 8);
            offset += 2;
            if (size == 0xffff) {
                if (tencent || offset != count) return nil;
                terminal = true; break;
            }
            if (!size || size > 32767 || size > count - offset || ++packets > 3000) return nil;
            offset += size;
        }
        return packets && (tencent || terminal) ? @"audio/silk" : nil;
    }
    if (count > 6 && !std::memcmp(bytes, "#!AMR\n", 6)) {
        // RFC 4867 AMR-NB storage frames, including SID and no-data.
        constexpr uint8_t sizes[] = {12,13,15,17,19,20,26,31,5,0,0,0,0,0,0,0};
        offset = 6;
        while (offset < count) {
            uint8_t header = bytes[offset++], type = (header >> 3) & 15;
            if ((header & 0x83) || (type >= 9 && type != 15) || ++packets > 3000 || sizes[type] > count - offset) return nil;
            offset += sizes[type];
        }
        return packets ? @"audio/amr" : nil;
    }
    return nil;
}
