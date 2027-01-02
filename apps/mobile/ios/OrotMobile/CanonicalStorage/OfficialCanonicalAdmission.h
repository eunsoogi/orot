#pragma once

#include "../CanonicalStartupCredentials.h"
#include "../MarkerlessCanonicalStartup.h"
#include "RecoveryAuthentication.hpp"
#include <sys/stat.h>

// The existing Swift ProtectedFileDirectory owner exposes only the bounded
// scratch lifecycle. This declaration matches its explicit Objective-C name.
@interface OrotCanonicalRecoveryScratch : NSObject
+ (instancetype)prepare;
@property(nonatomic, readonly) NSString *databasePath;
@property(nonatomic, readonly) BOOL readyForCopy;
- (BOOL)protectCopiedFiles;
- (BOOL)removeAfterClose;
@end

namespace orot::storage {

struct StartupCredential {
    explicit StartupCredential(std::string key) : bytes(std::move(key)) {}
    ~StartupCredential() { clear(); }
    void clear() {
        if (!bytes.empty())
            memset_s(bytes.data(), bytes.size(), 0, bytes.size());
        bytes.clear();
    }
    std::string bytes;
};

struct StartupBinding {
    std::optional<orot::startup::Marker> marker;
    orot::startup::KeyFingerprint key;
    bool isCurrent() const {
        const auto observed = orot::startup::readMarker();
        if (marker ? !orot::startup::sameMarker(*marker, observed) : observed.has_value())
            return false;
        StartupCredential currentKey(orot::startup::readKey().value_or(std::string{}));
        return !currentKey.bytes.empty() && orot::startup::fingerprint(currentKey.bytes) == key;
    }
};

struct StartupFileReservation {
    std::string path;
    orot::startup::FileIdentity identity;
    // Retain the exact scratch owner until both physical close and its
    // deletion are confirmed. Never discard a failed cleanup obligation.
    sqlite3 *unclosedAuthentication = nullptr;
    OrotCanonicalRecoveryScratch *unclosedScratch = nil;
};

inline bool authenticateExisting(StartupFileReservation &files,
                                 const std::function<bool()> &current, std::string_view key,
                                 bool allowAuthenticatedEmpty) {
    const auto exact = [&] {
        return current() && orot::startup::regularFile(files.path) == files.identity;
    };
    if (!exact())
        return false;
    // Official SQLite may create WAL/SHM even with SQLITE_OPEN_READONLY
    // when the original file's (encrypted) header selects WAL mode. A
    // hot journal may also require writes. Authenticate all existing file
    // sets in the protected, transient clone before opening the original.
    OrotCanonicalRecoveryScratch *scratch = [OrotCanonicalRecoveryScratch prepare];
    if (!scratch)
        return false;
    if (!scratch.readyForCopy) {
        files.unclosedScratch = scratch;
        return false;
    }
    auto authentication = authenticateRecovery(
        files.path, current, key,
        {
            scratch.databasePath.fileSystemRepresentation,
            [scratch] { return static_cast<bool>([scratch protectCopiedFiles]); },
            [scratch] { return static_cast<bool>([scratch removeAfterClose]); },
        },
        allowAuthenticatedEmpty);
    if (authentication.unclosedScratch || !authentication.scratchRemoved) {
        files.unclosedAuthentication = authentication.unclosedScratch;
        files.unclosedScratch = scratch;
        return false;
    }
    return authentication.proof && authentication.proof->current() && exact();
}

} // namespace orot::storage
