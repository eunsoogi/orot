#pragma once

namespace orot::startup {
// The application lifecycle owns the epoch. Only the commit instruction
// shares its lock, so a lock or scene loss wins before any stale commit.
inline std::atomic<uint64_t> protectionEpoch{0};
inline std::mutex protectionCommitMutex;

inline void setProtected(bool available) {
    std::lock_guard lock(protectionCommitMutex);
    const auto epoch = protectionEpoch.load();
    if (static_cast<bool>(epoch & 1) != available)
        protectionEpoch.store(epoch + 1);
}

inline opsqlite::CanonicalWriteProtection canonicalWriteProtection() {
    return {
        [] { return protectionEpoch.load(); },
        [](uint64_t expected, const std::function<bool()> &commit) {
            std::unique_lock lock(protectionCommitMutex, std::try_to_lock);
            return lock.owns_lock() && (expected & 1) && protectionEpoch.load() == expected &&
                   commit();
        },
    };
}
} // namespace orot::startup
