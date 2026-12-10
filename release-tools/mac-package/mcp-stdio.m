#include <limits.h>
#include <mach-o/dyld.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>

int main(void) {
    char executable[PATH_MAX], directory[PATH_MAX], runtime[PATH_MAX], script[PATH_MAX];
    uint32_t length = sizeof(executable);
    if (_NSGetExecutablePath(executable, &length) != 0 || !realpath(executable, directory)) {
        fputs("Could not locate the WeAL MCP launcher.\n", stderr);
        return 1;
    }
    char *end = strrchr(directory, '/');
    if (!end) return 1;
    *end = '\0';
    int runtimeLength = snprintf(runtime, sizeof(runtime), "%s/../../MacOS/WeAL 公开版", directory);
    int scriptLength = snprintf(script, sizeof(script), "%s/../app/mac/mcp-stdio.cjs", directory);
    if (runtimeLength < 0 || (size_t)runtimeLength >= sizeof(runtime) ||
        scriptLength < 0 || (size_t)scriptLength >= sizeof(script) ||
        setenv("ELECTRON_RUN_AS_NODE", "1", 1) != 0) {
        fputs("Could not prepare the WeAL MCP runtime.\n", stderr);
        return 1;
    }
    char *const arguments[] = {runtime, script, NULL};
    execv(runtime, arguments);
    fputs("Could not start the bundled WeAL MCP runtime.\n", stderr);
    return 1;
}
