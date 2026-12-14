#pragma once
#include <cstdint>

namespace orot::model_install::preparation_capacity {
inline constexpr uint64_t officialBytes = 4692606976ULL;
inline constexpr uint64_t workingReserve = 64ULL * 1024 * 1024;

// The received inode stays intact. The protected importer creates exactly
// one same-size candidate, which becomes the installed inode without copying.
constexpr uint64_t additionalFreeSpace(uint64_t bytes, bool includesDownload) {
    return bytes * (includesDownload ? 2 : 1) + workingReserve;
}

// The block comparison avoids overflow from multiplying the filesystem total.
enum class SpaceAdmission { unavailable, insufficient, sufficient };
constexpr SpaceAdmission classifySpace(uint64_t bytes, uint64_t fragment, uint64_t available) {
    if (!fragment)
        return SpaceAdmission::unavailable;
    const uint64_t blocks = bytes / fragment + (bytes % fragment != 0);
    return available < blocks ? SpaceAdmission::insufficient : SpaceAdmission::sufficient;
}

static_assert(additionalFreeSpace(officialBytes, false) == 4759715840ULL);
static_assert(additionalFreeSpace(officialBytes, true) == 9452322816ULL);
} // namespace orot::model_install::preparation_capacity
