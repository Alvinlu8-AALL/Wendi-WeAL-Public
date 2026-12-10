#include <cassert>
#include <cstring>

static unsigned forwarded = 0;
extern "C" void fixtureFinalize(void *message, int mode) {
    assert(mode == 1 || mode == 0);
    ++forwarded;
    // The production observer must copy before this simulated original consumes the content.
    std::memset(static_cast<char *>(message) + 0x130, 0, 24);
}
extern "C" unsigned fixtureForwardedCount(void) { return forwarded; }
