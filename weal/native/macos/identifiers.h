#pragma once

#include <string_view>
#ifdef __OBJC__
#import <Foundation/Foundation.h>
#endif

namespace weal {
#ifdef __OBJC__
inline std::string_view identifierBytes(NSString *value) {
    if (![value isKindOfClass:NSString.class] || !value.length || value.length > 127) return {};
    const char *bytes = value.UTF8String;
    return bytes ? std::string_view(bytes, [value lengthOfBytesUsingEncoding:NSUTF8StringEncoding]) : std::string_view{};
}
#endif

inline bool asciiId(std::string_view value) {
    if (value.empty() || value.size() > 127) return false;
    for (unsigned char c : value) {
        if (!((c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') ||
              (c >= '0' && c <= '9') || c == '_' || c == '-' || c == '.')) return false;
    }
    return true;
}

inline bool person(std::string_view value) {
    if (!asciiId(value) || value.substr(0, 3) == "gh_") return false;
    for (auto system : {"filehelper", "weixin", "fmessage", "newsapp", "medianote", "notification_messages"})
        if (value == system) return false;
    return true;
}

inline bool room(std::string_view value) {
    constexpr std::string_view suffix = "@chatroom";
    if (value.size() <= suffix.size() || value.size() > 127) return false;
    return value.substr(value.size() - suffix.size()) == suffix && asciiId(value.substr(0, value.size() - suffix.size()));
}
}
