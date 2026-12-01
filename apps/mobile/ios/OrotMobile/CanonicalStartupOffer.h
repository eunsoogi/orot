#pragma once
#include "MarkerlessCanonicalStartup.h"

#ifdef OROT_STARTUP_TEST_FILE_PROTECTION
void OrotTestBeforeMarkerlessPublication();
#endif

namespace {

// Key bytes stay native and are cleared even if runtime retirement drops the
// queued invoker callback before the database has opened.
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

struct PendingFiles {
    std::string path;
    orot::startup::FileIdentity identity;
};

struct Pending {
    opsqlite::PendingCanonicalLocalTransfer transfer;
    opsqlite::ProtectionCheck protectedNow;
    StartupBinding binding;
    std::optional<PendingFiles> files;

    std::optional<opsqlite::CanonicalLocalOwnership> checkedOwner = std::nullopt;
    bool eligible = false;

    // Authenticate before giving JS a facade that can run ordinary setup.
    bool checkExisting(facebook::jsi::Runtime &runtime) {
        auto ownership = transfer.publication->finishVerifiedOnExecutor(
            runtime, transfer.facade, [this](sqlite3 *database) {
                // A deferred transaction pins all schema and Settings reads
                // to one snapshot without reserving a writer in preflight.
                if (!original(database) ||
                    sqlite3_exec(database, "BEGIN", nullptr, nullptr, nullptr) != SQLITE_OK)
                    return false;
                orot_sqlcipher_startup_probe(database, 1);
                const auto catalog = orot::startup::readCatalog(database);
                eligible = catalog == orot::startup::Catalog::populated &&
                           orot::verifyCommittedSetup(database) &&
                           orot::startup::hasCurrentSettings(database);
                const bool ended =
                    sqlite3_exec(database, "ROLLBACK", nullptr, nullptr, nullptr) == SQLITE_OK;
                const auto disposition = static_cast<orot::startup::ProbeDisposition>(
                    orot_sqlcipher_startup_probe(database, 0));
                const bool readable = disposition == orot::startup::ProbeDisposition::guarded &&
                                      catalog != orot::startup::Catalog::unreadable;
                eligible = eligible && readable && !orot::startup::hasSidecars(files->path);
                return (readable ||
                        disposition == orot::startup::ProbeDisposition::authenticatedWal) &&
                       ended && original(database);
            });
        if (!ownership)
            return false;
        checkedOwner.emplace(*ownership);
        return true;
    }

    bool original(sqlite3 *database) const {
        return files && protectedNow() && binding.isCurrent() &&
               orot::startup::markerlessFileIdentity(files->path) == files->identity &&
               orot::startup::isOriginalMainFile(database) && protectedNow();
    }

    bool current() const {
        return protectedNow() &&
               (binding.marker ||
                (checkedOwner && checkedOwner->isOpen() && files && binding.isCurrent() &&
                 orot::startup::regularFile(files->path) == files->identity));
    }

    bool publishProtected(const std::shared_ptr<opsqlite::OrotLocalRuntimeHolder> &holder,
                          const opsqlite::CanonicalLocalOwnership &ownership,
                          std::mutex &publicationMutex,
                          const std::function<uint64_t()> &useProtectedData) const {
        // SQLite and Keychain work stay outside the lock used by the main
        // protection callback. Only the final epoch check and install serialize.
        std::lock_guard lock(publicationMutex);
        return protectedNow() && holder->publishCanonicalOwner(
                                     std::make_shared<const opsqlite::CanonicalLocalOwnership>(
                                         ownership.requiringProtectionForUse(useProtectedData)));
    }

    bool completeMarkerless(const std::shared_ptr<opsqlite::OrotLocalRuntimeHolder> &holder,
                            std::mutex &publicationMutex,
                            const std::function<uint64_t()> &useProtectedData) {
        // An unsupported schema may finish ordinary initialization on this
        // facade. This operation can never promote it to a canonical owner.
        if (!current())
            return false;
        return checkedOwner->withProtectedReadFence([&](sqlite3 *database) {
            if (!eligible)
                return current() && files &&
                       orot::startup::regularFile(files->path) == files->identity &&
                       orot::startup::isOriginalMainFile(database);
            if (!original(database) || orot::startup::hasSidecars(files->path) ||
                !orot::verifyCommittedSetup(database) ||
                !orot::startup::hasCurrentSettings(database) || !original(database))
                return false;
            // Serialize only the epoch check and install. SQLite and Keychain
            // work stay outside the lock used by the protection callback.
#ifdef OROT_STARTUP_TEST_FILE_PROTECTION
            OrotTestBeforeMarkerlessPublication();
#endif
            return publishProtected(holder, *checkedOwner, publicationMutex, useProtectedData);
        });
    }

    bool verify(sqlite3 *database) const {
        if (!protectedNow() || !binding.isCurrent() || !orot::verifyCommittedSetup(database))
            return false;
        if (!files)
            return true;
        // Check newly created SQLite sidecars too before transitioning the exact marker.
        return orot::startup::regularFile(files->path) == files->identity &&
               orot::startup::protectPendingFiles(files->path) == files->identity &&
               protectedNow() && binding.isCurrent() &&
               orot::startup::updatePendingMarker(*binding.marker);
    }
};

} // namespace
