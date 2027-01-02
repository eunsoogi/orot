#define __STDC_WANT_LIB_EXT1__ 1
#include <string.h>
#import "OfficialCanonicalFactory.h"
#include "OfficialCanonicalAdmission.h"
#include "OfficialCanonicalTransfer.hpp"

#if defined(OROT_STARTUP_TEST_FILE_PROTECTION)
void OrotTestBeforeMarkerlessPublication();
#endif
namespace orot::storage {
namespace {
// This replaces the old private pager probe and separate markerless opener.
// The eventual cutover joins this same generation callback to app lifecycle.
std::atomic<uint64_t> protectionEpoch{0};
std::mutex protectionPublicationMutex;

struct StartupAttempt {
    std::optional<StartupFileReservation> files;
};
struct StartupOwner {
    bool required = false;
    std::shared_ptr<StartupAttempt> attempt;
};

struct RetireAttempt {
    std::shared_ptr<StartupOwner> owner;
    std::shared_ptr<StartupAttempt> attempt;
    std::shared_ptr<CanonicalRuntimeHolder> holder;
    void operator()() const {
        if (owner->attempt != attempt || holder->canonicalOwner() ||
            (attempt->files && (attempt->files->unclosedAuthentication || attempt->files->unclosedScratch))) return;
        holder->releaseRetiredCanonicalAttempt();
        owner->attempt.reset();
    }
};

template <typename Callback>
jsi::Function noArgumentMethod(jsi::Runtime &rt, const char *name, Callback callback) {
    return jsi::Function::createFromHostFunction(rt, jsi::PropNameID::forAscii(rt, name), 0,
        [callback = std::move(callback)](jsi::Runtime &runtime, const jsi::Value &, const jsi::Value *, size_t count) -> jsi::Value {
            if (count) throw SqliteError(SQLITE_MISUSE);
            return callback(runtime);
        });
}

struct Pending {
    PendingCanonicalLocalTransfer transfer;
    StartupBinding binding;
    std::function<bool()> protectedNow;
    RetireAttempt retire;

    bool current() const {
        const auto &files = retire.attempt->files;
        return files && protectedNow() && binding.isCurrent() &&
               orot::startup::regularFile(files->path) == files->identity;
    }

    bool verify(sqlite3 *database) const {
        const auto &files = retire.attempt->files;
        return current() && orot::startup::isOriginalMainFile(database) &&
               orot::verifyCommittedSetup(database) && orot::startup::hasCurrentSettings(database) &&
               orot::startup::protectPendingFiles(files->path) == files->identity && current();
    }
};

jsi::Object offer(jsi::Runtime &rt, const std::shared_ptr<Pending> &pending) {
    jsi::Object object(rt);
    object.setProperty(rt, "raw", jsi::Value(rt, pending->transfer.facade));
    object.setProperty(rt, "isCurrent", noArgumentMethod(rt, "isCurrent", [pending](jsi::Runtime &) {
        return jsi::Value(pending->current());
    }));
    object.setProperty(rt, "publish", noArgumentMethod(rt, "publish", [pending](jsi::Runtime &runtime) {
        auto verified = pending->transfer.publication->finishVerifiedOnExecutor(runtime,
            pending->transfer.facade, [pending](sqlite3 *db) { return pending->verify(db); });
        if (!verified) return jsi::Value(false);
        // Only the original pending marker may transition. The already-ready
        // and markerless installations retain their existing marker state.
        const auto &marker = pending->binding.marker;
        if (marker && marker->state == orot::startup::MarkerState::pending) {
            if (!pending->current() || !orot::startup::updatePendingMarker(*marker)) return jsi::Value(false);
        } else if (!pending->current()) return jsi::Value(false);
        #if defined(OROT_STARTUP_TEST_FILE_PROTECTION)
        OrotTestBeforeMarkerlessPublication();
#endif
        std::lock_guard lock(protectionPublicationMutex);
        return jsi::Value(pending->protectedNow() && pending->retire.holder->publishCanonicalOwner(
            std::make_shared<const CanonicalLocalOwnership>(verified->requiringProtectionForUse(
                [] { return protectionEpoch.load(); }))));
    }));
    object.setProperty(rt, "releaseAfterClose", noArgumentMethod(rt, "releaseAfterClose", [pending](jsi::Runtime &runtime) {
        if (!pending->transfer.publication->physicalCloseConfirmedOnExecutor(runtime, pending->transfer.facade))
            return jsi::Value(false);
        pending->retire();
        return jsi::Value(true);
    }));
    return object;
}

} // namespace

// This callback is linked by the final replacement application factory, not a
// library-private key-cache hook. Stock Community does not retain a KDF memo.
void setOfficialCanonicalStartupProtected(BOOL available) {
    std::lock_guard lock(protectionPublicationMutex);
    const auto epoch = protectionEpoch.load();
    if (static_cast<bool>(epoch & 1) != static_cast<bool>(available)) protectionEpoch.store(epoch + 1);
}

void installOfficialFactory(jsi::Runtime &runtime, const std::shared_ptr<CanonicalRuntimeHolder> &holder) {
    auto owner = std::make_shared<StartupOwner>();
    const auto install = [&](const char *name, bool firstInstall) {
        runtime.global().setProperty(runtime, name, noArgumentMethod(runtime, name,
            [holder, owner, firstInstall](jsi::Runtime &rt) -> jsi::Value {
                if (owner->attempt) {
                    if (!holder->retryFailedAuthentication()) throw SqliteError(SQLITE_MISUSE);
                    owner->attempt.reset();
                }
                const auto epoch = protectionEpoch.load();
                if (!(epoch & 1)) {
                    if (owner->required || firstInstall) throw SqliteError(SQLITE_MISUSE);
                    return jsi::Value::null();
                }
                const auto marker = orot::startup::readMarker();
                if (firstInstall && (!marker || marker->state != orot::startup::MarkerState::pending))
                    throw SqliteError(SQLITE_MISUSE);
                auto key = orot::startup::readKey();
                if (!key) {
                    if (firstInstall || owner->required) throw SqliteError(SQLITE_MISUSE);
                    return jsi::Value::null();
                }
                owner->required = true;
                auto attempt = std::make_shared<StartupAttempt>();
                owner->attempt = attempt;
                const RetireAttempt retire{owner, attempt, holder};
                StartupBinding binding{marker, orot::startup::fingerprint(*key)};
                auto credential = std::make_shared<StartupCredential>(std::move(*key));
                const auto protection = [epoch] { return protectionEpoch.load() == epoch; };
                auto start = jsi::Function::createFromHostFunction(rt, jsi::PropNameID::forAscii(rt, "open"), 2,
                    [holder, credential, protection, retire, binding, firstInstall](jsi::Runtime &current,
                        const jsi::Value &, const jsi::Value *args, size_t count) -> jsi::Value {
                        if (count != 2) throw SqliteError(SQLITE_MISUSE);
                        auto resolve = std::make_shared<jsi::Function>(args[0].getObject(current).getFunction(current));
                        auto reject = std::make_shared<jsi::Function>(args[1].getObject(current).getFunction(current));
                        if (!holder->requestCanonicalTransfer([credential, protection, resolve, reject,
                            retire, binding, firstInstall](auto &opening) {
                            auto &rt = opening.runtime();
                            bool transferEntered = false;
                            try {
                                const auto valid = [&] { return opening.current() && protection() && binding.isCurrent(); };
                                if (!valid()) throw SqliteError(SQLITE_MISUSE);
                                const auto path = orot::startup::databasePath(opening.folder());
                                if (firstInstall) orot::startup::reserveFreshFile(path);
                                // The existing marker/key admission owns file
                                // creation, and all other paths must find the
                                // original protected file rather than create.
                                const bool pending = binding.marker && binding.marker->state == orot::startup::MarkerState::pending;
                                const auto identityValue = pending
                                    ? std::optional<orot::startup::FileIdentity>{orot::startup::protectPendingFiles(path)}
                                    : orot::startup::regularFile(path);
                                if (!identityValue) throw SqliteError(SQLITE_CANTOPEN);
                                const auto identity = *identityValue;
                                retire.attempt->files.emplace(StartupFileReservation{path, identity});
                                auto &files = *retire.attempt->files;
                                struct stat information {};
                                if (lstat(path.c_str(), &information) != 0 ||
                                    information.st_dev != identity.device || information.st_ino != identity.inode)
                                    throw SqliteError(SQLITE_MISUSE);
                                const bool emptyReserved = pending && information.st_size == 0 &&
                                    orot::startup::onlyEmptySidecars(path);
                                if (!emptyReserved && !authenticateExisting(files, valid, credential->bytes, true))
                                    throw SqliteError(SQLITE_NOTADB);
                                if (!valid() || orot::startup::regularFile(path) != identity ||
                                    orot::startup::protectPendingFiles(path) != identity || !valid())
                                    throw SqliteError(SQLITE_MISUSE);
                                transferEntered = true;
                                auto transfer = beginOfficialCanonicalTransfer(*retire.holder, opening, path,
                                    credential->bytes, protection, retire);
                                credential->clear();
                                auto result = std::make_shared<Pending>(Pending{std::move(transfer), binding, protection, retire});
                                resolve->call(rt, offer(rt, result));
                            } catch (...) {
                                credential->clear();
                                if (!transferEntered) {
                                    if (retire.attempt->files && (retire.attempt->files->unclosedAuthentication ||
                                        retire.attempt->files->unclosedScratch)) {
                                        retire.holder->holdFailedAuthentication([attempt = retire.attempt] {
                                            auto &files = *attempt->files;
                                            if (files.unclosedAuthentication &&
                                                orot::closePhysical(files.unclosedAuthentication) != SQLITE_OK) return false;
                                            if (files.unclosedScratch && ![files.unclosedScratch removeAfterClose]) return false;
                                            files.unclosedScratch = nil;
                                            return true;
                                        });
                                    }
                                    retire(); // No original SQLite handle opened.
                                }
                                reject->call(rt, jsi::String::createFromAscii(rt, "Canonical database open failed"));
                            }
                        })) {
                            credential->clear();
                            if (retire.owner->attempt == retire.attempt) retire.owner->attempt.reset();
                            reject->call(current, jsi::String::createFromAscii(current, "Canonical database owner unavailable"));
                        }
                        return jsi::Value::undefined();
                    });
                return rt.global().getPropertyAsFunction(rt, "Promise").callAsConstructor(rt, start);
            }));
    };
    install("__orotOpenReadyDatabase", false);
    install("__orotOpenPendingDatabase", true);
}
} // namespace orot::storage

void OrotInstallOfficialCanonicalDatabaseFactory(facebook::jsi::Runtime &runtime,
    const std::shared_ptr<orot::storage::CanonicalRuntimeHolder> &holder) {
    orot::storage::installOfficialFactory(runtime, holder);
}
