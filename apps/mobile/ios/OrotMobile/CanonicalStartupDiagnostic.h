#pragma once
#import <Foundation/Foundation.h>
#include <TargetConditionals.h>
#include <cstdio>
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
    NSUserDefaults *defaults = NSUserDefaults.standardUserDefaults;
    const char *const codes[] = {"protection-set",        "protection-set-failed",
                                 "protection-readback",   "protection-readback-failed",
                                 "sqlcipher-open-failed", "offer-resolved"};
    const auto code = codes[static_cast<unsigned>(event)];
    if ([[defaults stringForKey:@"OROT_TRANSCRIPTION_PROBE_MODE"]
            isEqualToString:@"selected-encounter-native"]) {
        os_log(OS_LOG_DEFAULT, "selected-encounter-startup %{public}s", code);
    }
    // The two app-hosted cases opt in through an in-process, nonpersistent domain.
    if ((event == StartupEvent::protectionSetFailed ||
         event == StartupEvent::protectionReadbackFailed ||
         event == StartupEvent::sqlCipherOpenFailed) &&
        [defaults boolForKey:@"OROT_TEST_HOST"] &&
        [[defaults volatileDomainForName:@"OrotCanonicalStartupObservation"][@"enabled"]
            isEqual:@YES]) {
        std::fprintf(stderr, "OROT_TEST_CANONICAL_STARTUP %s\n", code);
    }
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
