#pragma once

#include <SQLCipher/sqlite3.h>

namespace orot {

// Unlike close_v2, SQLITE_OK proves that no statement kept this handle as a
// zombie. Preserve the exact pointer on BUSY and keep its owner retired.
inline int closePhysical(sqlite3 *&handle) noexcept {
    if (!handle)
        return SQLITE_MISUSE;
    const int result = sqlite3_close(handle);
    if (result == SQLITE_OK)
        handle = nullptr;
    return result;
}

} // namespace orot
