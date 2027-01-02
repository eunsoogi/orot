#pragma once

#include "SqliteOpen.hpp"
#include <fcntl.h>
#include <unistd.h>

namespace orot::storage {
struct BackupResult {
    int status;
    sqlite3 *unclosedDestination;
};

// Official online backup API preserves the source connection's change counters.
// Both endpoints are ordinary stock SQLCipher connections keyed separately.
// No destination operation is made while the backup handle is active.
inline BackupResult copyEncryptedDatabase(sqlite3 *source, const std::string &destination,
                                          std::string_view key) {
    const int reserved =
        ::open(destination.c_str(), O_WRONLY | O_CREAT | O_EXCL | O_CLOEXEC | O_NOFOLLOW, 0600);
    if (reserved < 0)
        return {SQLITE_CANTOPEN, nullptr};
    ::close(reserved);
    auto opened = openEncrypted(destination, OpenMode::Existing, key);
    auto *db = opened.handle;
    int status = opened.status;
    if (opened.usable()) {
        status = sqlite3_exec(db, "PRAGMA cipher_memory_security=ON", nullptr, nullptr, nullptr);
        if (status == SQLITE_OK) {
            sqlite3_backup *backup = sqlite3_backup_init(db, "main", source, "main");
            if (!backup)
                status = sqlite3_errcode(db);
            else {
                const int copied = sqlite3_backup_step(backup, -1);
                const int finished = sqlite3_backup_finish(backup);
                status = copied == SQLITE_DONE ? finished : copied;
            }
        }
    }
    if (db) {
        const int closed = orot::closePhysical(db);
        if (closed != SQLITE_OK)
            return {closed, db};
    }
    return {status, nullptr};
}
} // namespace orot::storage
