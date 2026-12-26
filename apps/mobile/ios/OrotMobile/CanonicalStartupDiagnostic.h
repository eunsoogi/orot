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

#if defined(OROT_TESTS) || defined(OROT_STARTUP_DIAGNOSTIC_HOST_TEST)
inline NSString *protectionGrade(id value) {
    if (!value || value == NSNull.null)
        return @"missing";
    if ([value isEqual:NSFileProtectionComplete] || [value isEqual:NSURLFileProtectionComplete])
        return @"complete";
    if ([value isEqual:NSFileProtectionCompleteUnlessOpen] ||
        [value isEqual:NSURLFileProtectionCompleteUnlessOpen])
        return @"unless-open";
    if ([value isEqual:NSFileProtectionCompleteUntilFirstUserAuthentication] ||
        [value isEqual:NSURLFileProtectionCompleteUntilFirstUserAuthentication])
        return @"until-first-authentication";
    if ([value isEqual:NSFileProtectionNone] || [value isEqual:NSURLFileProtectionNone])
        return @"none";
    return @"other";
}

inline NSString *protectionErrorDomain(NSError *error) {
    if (!error)
        return @"none";
    NSString *domain = error.domain;
    if ([domain isEqualToString:NSCocoaErrorDomain])
        return @"cocoa";
    if ([domain isEqualToString:NSPOSIXErrorDomain])
        return @"posix";
    return @"other";
}

// Whether the volume that holds a file can enforce file protection at all.
enum class VolumeProtection { supported, unsupported, unavailable };

inline const char *volumeProtectionLabel(VolumeProtection volume) {
    if (volume == VolumeProtection::supported)
        return "supported";
    return volume == VolumeProtection::unsupported ? "unsupported" : "unavailable";
}

inline NSString *protectionReadbackDetails(const char *target, const char *branch, id observed,
                                           NSError *error, VolumeProtection volume) {
    NSString *result =
        error ? @"query-error" : (observed && observed != NSNull.null ? @"mismatch" : @"missing");
    return [NSString stringWithFormat:@"target=%s expected=complete observed=%@ branch=%s "
                                      @"result=%@ error_domain=%@ error_code=%@ volume=%s",
                                      target, protectionGrade(observed), branch, result,
                                      protectionErrorDomain(error),
                                      error ? @(error.code).stringValue : @"none",
                                      volumeProtectionLabel(volume)];
}
#endif

#if defined(OROT_TESTS) && TARGET_OS_SIMULATOR
// Ask about the volume of this exact file. A failed or missing answer stays
// "unavailable" and must never be read as "unsupported".
inline VolumeProtection volumeProtection(NSString *file) {
    id supported = nil;
    if (![[NSURL fileURLWithPath:file] getResourceValue:&supported
                                                 forKey:NSURLVolumeSupportsFileProtectionKey
                                                  error:nullptr] ||
        ![supported isKindOfClass:NSNumber.class])
        return VolumeProtection::unavailable;
    return [supported boolValue] ? VolumeProtection::supported : VolumeProtection::unsupported;
}

inline void traceProtectionReadback(const char *target, const char *branch, id observed,
                                    NSError *error, VolumeProtection volume) {
    NSUserDefaults *defaults = NSUserDefaults.standardUserDefaults;
    if ([defaults boolForKey:@"OROT_TEST_HOST"] &&
        [[defaults volatileDomainForName:@"OrotCanonicalStartupObservation"][@"enabled"]
            isEqual:@YES]) {
        std::fprintf(stderr, "OROT_TEST_CANONICAL_PROTECTION %s\n",
                     protectionReadbackDetails(target, branch, observed, error, volume).UTF8String);
    }
}
#endif

template <typename Open> auto traceSQLCipherOpen(Open open) {
    try {
        return open();
    } catch (...) {
        traceStartup(StartupEvent::sqlCipherOpenFailed);
        throw;
    }
}
} // namespace orot::startup
