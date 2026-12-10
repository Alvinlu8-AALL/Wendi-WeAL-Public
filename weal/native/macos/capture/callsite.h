#pragma once
#include <cstdint>

namespace weal {
// Replaces one BL in the calling process. Install during a quiescent startup
// phase, before any thread can execute the source page. The patcher must reside
// in another image. The replacement and its island live until process exit.
enum class CallsiteResult { installed, unsupported, invalid, unreadable, occupied, allocation, protection, protectionRestore };
// protectionRestore is a fatal startup failure. The source page may have lost
// execution permission and the caller must abort startup instead of continuing.
CallsiteResult replaceCall(uintptr_t site, uintptr_t original, uintptr_t replacement);
}
