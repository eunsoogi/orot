#pragma once
#import <Foundation/Foundation.h>
#include <TargetConditionals.h>
#include <os/log.h>

namespace orot::startup {
enum class StartupEvent {
    protectionSet,
    protectionSetFailed,
    protectionReadback,
    protectionReadbackFailed,
    sqlCipherOpenFailed,
    offerResolved,
};

// A closed vocabulary gives the opt-in Simulator probe a stage without
// exposing exception text, a file path, SQL, or credentials.
inline void traceStartup([[maybe_unused]] StartupEvent event) {
#if defined(OROT_TESTS) && TARGET_OS_SIMULATOR
    if (![[NSUserDefaults.standardUserDefaults stringForKey:@"OROT_TRANSCRIPTION_PROBE_MODE"]
            isEqualToString:@"selected-encounter-native"])
        return;
    const char *const codes[] = {"protection-set",        "protection-set-failed",
                                 "protection-readback",   "protection-readback-failed",
                                 "sqlcipher-open-failed", "offer-resolved"};
    os_log(OS_LOG_DEFAULT, "selected-encounter-startup %{public}s",
           codes[static_cast<unsigned>(event)]);
#endif
}

template <typename Open> auto traceSQLCipherOpen(Open open) {
    try {
        return open();
    } catch (...) {
        traceStartup(StartupEvent::sqlCipherOpenFailed);
        throw;
    }
}
} // namespace orot::startup
