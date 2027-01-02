#pragma once

#include "RecoveryFileSet.hpp"
#include "SqliteOpen.hpp"
#include "SqliteQuery.hpp"
#include <functional>

namespace orot::storage {

struct RecoveryScratch {
    std::string path;
    std::function<bool()> protectCopiedFiles;
    std::function<bool()> removeAfterClose;
};

struct RecoveryAuthentication {
    // Only a successful stock read on the recovered scratch copy, confirmed
    // physical close, cleanup, and the still-current original owner produce
    // this witness. The caller checks it again immediately before original open.
    std::optional<RecoveryFileSet> proof;
    sqlite3 *unclosedScratch = nullptr;
    bool scratchRemoved = false;
};

// Caller retains its startup reservation and the actual protected scratch
// directory object for the duration. An unclosed handle never authorizes
// original recovery or scratch deletion; it stays with that same owner.
inline RecoveryAuthentication authenticateRecovery(const std::string &original,
                                                   RecoveryFileSet::Current current,
                                                   std::string_view key,
                                                   const RecoveryScratch &scratch,
                                                   bool allowAuthenticatedEmpty = false) {
    RecoveryAuthentication result;
    std::optional<RecoveryFileSet> fileSet;
    sqlite3 *db = nullptr;
    bool authenticated = false;
    try {
        fileSet.emplace(RecoveryFileSet::capture(original, std::move(current)));
        fileSet->copyTo(scratch.path);
        if (scratch.protectCopiedFiles() && fileSet->current()) {
            auto opened = openEncrypted(scratch.path, OpenMode::Existing, key);
            db = opened.handle;
            // SQLCipher authenticates the stored pages on actual access,
            // not merely when sqlite3_open or sqlite3_key returns OK.
            if (opened.usable()) {
                const auto rows = execute(db, "SELECT count(*) AS count FROM main.sqlite_schema");
                if (rows.rows.size() == 1) {
                    const auto *count = std::get_if<double>(&rows.rows.front().at("count"));
                    // A zero-length file can answer an empty catalog without
                    // proving a key. An authentic nonzero SQLCipher file may
                    // legitimately have an empty catalog (legacy startup).
                    authenticated = count &&
                                    (*count > 0 || (*count == 0 && allowAuthenticatedEmpty &&
                                                    fileSet->hasMainBytes())) &&
                                    fileSet->current();
                }
            }
        }
    } catch (...) {
        // An original file change, unavailable protection or wrong key never
        // becomes an authenticated owner. Error text can contain private paths.
    }
    if (db && orot::closePhysical(db) != SQLITE_OK) {
        result.unclosedScratch = db;
        return result;
    }
    result.scratchRemoved = scratch.removeAfterClose();
    try {
        if (authenticated && result.scratchRemoved && fileSet && fileSet->current())
            result.proof = std::move(fileSet);
    } catch (...) {
        // The existing owner or file set retired during cleanup.
    }
    return result;
}

} // namespace orot::storage
