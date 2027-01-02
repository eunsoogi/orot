#pragma once

#include "OrotPhysicalClose.hpp"
#include <SQLCipher/sqlite3.h>
#include <climits>
#include <string>
#include <string_view>

namespace orot::storage {

enum class OpenMode { ReadOnlyExisting, Existing, CreateAuthorized };

struct OpenResult {
    sqlite3 *handle = nullptr;
    int status = SQLITE_ERROR;
    // A usable handle may still have an incorrect encryption key. Existing
    // database authentication and canonical publication belong to its owner.
    bool usable() const { return status == SQLITE_OK && handle != nullptr; }
};

inline int openFlags(OpenMode mode) {
    const int common = SQLITE_OPEN_FULLMUTEX | SQLITE_OPEN_PRIVATECACHE;
    switch (mode) {
    case OpenMode::ReadOnlyExisting:
        return common | SQLITE_OPEN_READONLY;
    case OpenMode::Existing:
        return common | SQLITE_OPEN_READWRITE;
    case OpenMode::CreateAuthorized:
        return common | SQLITE_OPEN_READWRITE | SQLITE_OPEN_CREATE;
    }
    return common | SQLITE_OPEN_READONLY;
}

inline OpenResult openedDatabase(const std::string &path, OpenMode mode) {
    OpenResult result;
    result.status = sqlite3_open_v2(path.c_str(), &result.handle, openFlags(mode), nullptr);
    if (result.status != SQLITE_OK && result.handle) {
        // A failed open may still return a handle. Keep its identity on an
        // unconfirmed close so the caller never reports a false retirement.
        const int closed = orot::closePhysical(result.handle);
        if (closed != SQLITE_OK)
            result.status = closed;
    }
    return result;
}

// The caller supplies the same native Keychain credential representation used
// by the existing encrypted DB. Do not reinterpret a 64-character passphrase
// as an x'…' raw key and never retain it in another process/global cache.
// For original recovery file sets the caller must authenticate the key against
// the protected scratch copy first, under the existing startup reservation.
inline OpenResult openEncrypted(const std::string &path, OpenMode mode, std::string_view key) {
    if (key.empty() || key.size() > INT_MAX)
        return {nullptr, SQLITE_MISUSE};
    auto result = openedDatabase(path, mode);
    if (!result.usable())
        return result;
    result.status = sqlite3_key_v2(result.handle, "main", key.data(), static_cast<int>(key.size()));
    if (result.status != SQLITE_OK) {
        const int closed = orot::closePhysical(result.handle);
        if (closed != SQLITE_OK)
            result.status = closed;
    }
    return result;
}

// The bundled public nutrition reference is the only unencrypted owner. Its
// path must come from the existing native bundle-location provider.
inline OpenResult openBundledNutrition(const std::string &path) {
    return openedDatabase(path, OpenMode::ReadOnlyExisting);
}

} // namespace orot::storage
