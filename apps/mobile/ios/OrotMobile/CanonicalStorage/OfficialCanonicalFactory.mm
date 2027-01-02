#define __STDC_WANT_LIB_EXT1__ 1
#include <string.h>
#import "OfficialCanonicalFactory.h"
#include "OfficialCanonicalAdmission.h"
#include "OfficialCanonicalTransfer.hpp"

#include "OfficialCanonicalPublication.hpp"

namespace orot::storage {

// This callback is linked by the final replacement application factory, not a
// library-private key-cache hook. Stock Community does not retain a KDF memo.
void setOfficialCanonicalStartupProtected(BOOL available) {
    std::lock_guard lock(protectionPublicationMutex);
    const auto epoch = protectionEpoch.load();
    if (static_cast<bool>(epoch & 1) != static_cast<bool>(available))
        protectionEpoch.store(epoch + 1);
}

void installOfficialFactory(jsi::Runtime &runtime,
                            const std::shared_ptr<CanonicalRuntimeHolder> &holder) {
    auto owner = std::make_shared<StartupOwner>();
    const auto install = [&](const char *name, bool firstInstall) {
        runtime.global().setProperty(
            runtime, name,
            noArgumentMethod(
                runtime, name, [holder, owner, firstInstall](jsi::Runtime &rt) -> jsi::Value {
                    if (owner->attempt) {
                        if (!holder->retryFailedAuthentication())
                            throw SqliteError(SQLITE_MISUSE);
                        owner->attempt.reset();
                    }
                    const auto epoch = protectionEpoch.load();
                    if (!(epoch & 1)) {
                        if (owner->required || firstInstall)
                            throw SqliteError(SQLITE_MISUSE);
                        return jsi::Value::null();
                    }
                    const auto marker = orot::startup::readMarker();
                    if (firstInstall &&
                        (!marker || marker->state != orot::startup::MarkerState::pending))
                        throw SqliteError(SQLITE_MISUSE);
                    auto key = orot::startup::readKey();
                    if (!key) {
                        if (firstInstall || owner->required)
                            throw SqliteError(SQLITE_MISUSE);
                        return jsi::Value::null();
                    }
                    owner->required = true;
                    auto attempt = std::make_shared<StartupAttempt>();
                    owner->attempt = attempt;
                    const RetireAttempt retire{owner, attempt, holder};
                    StartupBinding binding{marker, orot::startup::fingerprint(*key)};
                    auto credential = std::make_shared<StartupCredential>(std::move(*key));
                    const auto protection = [epoch] { return protectionEpoch.load() == epoch; };
                    auto start = jsi::Function::createFromHostFunction(
                        rt, jsi::PropNameID::forAscii(rt, "open"), 2,
                        [holder, credential, protection, retire, binding,
                         firstInstall](jsi::Runtime &current, const jsi::Value &,
                                       const jsi::Value *args, size_t count) -> jsi::Value {
                            if (count != 2)
                                throw SqliteError(SQLITE_MISUSE);
                            auto resolve = std::make_shared<jsi::Function>(
                                args[0].getObject(current).getFunction(current));
                            auto reject = std::make_shared<jsi::Function>(
                                args[1].getObject(current).getFunction(current));
                            if (!holder->requestCanonicalTransfer([credential, protection, resolve,
                                                                   reject, retire, binding,
                                                                   firstInstall](auto &opening) {
                                    auto &rt = opening.runtime();
                                    bool transferEntered = false;
                                    try {
                                        const auto valid = [&] {
                                            return opening.current() && protection() &&
                                                   binding.isCurrent();
                                        };
                                        if (!valid())
                                            throw SqliteError(SQLITE_MISUSE);
                                        const auto path =
                                            orot::startup::databasePath(opening.folder());
                                        if (firstInstall)
                                            orot::startup::reserveFreshFile(path);
                                        // The existing marker/key admission owns file
                                        // creation, and all other paths must find the
                                        // original protected file rather than create.
                                        const bool pending =
                                            binding.marker &&
                                            binding.marker->state ==
                                                orot::startup::MarkerState::pending;
                                        const auto identityValue =
                                            pending ? std::optional<
                                                          orot::startup::
                                                              FileIdentity>{orot::startup::
                                                                                protectPendingFiles(
                                                                                    path)}
                                                    : orot::startup::regularFile(path);
                                        if (!identityValue)
                                            throw SqliteError(SQLITE_CANTOPEN);
                                        const auto identity = *identityValue;
                                        retire.attempt->files.emplace(
                                            StartupFileReservation{path, identity});
                                        auto &files = *retire.attempt->files;
                                        struct stat information{};
                                        if (lstat(path.c_str(), &information) != 0 ||
                                            information.st_dev != identity.device ||
                                            information.st_ino != identity.inode)
                                            throw SqliteError(SQLITE_MISUSE);
                                        const bool emptyReserved =
                                            pending && information.st_size == 0 &&
                                            orot::startup::onlyEmptySidecars(path);
                                        if (!emptyReserved &&
                                            !authenticateExisting(files, valid, credential->bytes,
                                                                  true))
                                            throw SqliteError(SQLITE_NOTADB);
                                        if (!valid() ||
                                            orot::startup::regularFile(path) != identity ||
                                            orot::startup::protectPendingFiles(path) != identity ||
                                            !valid())
                                            throw SqliteError(SQLITE_MISUSE);
                                        transferEntered = true;
                                        auto transfer = beginOfficialCanonicalTransfer(
                                            *retire.holder, opening, path, credential->bytes,
                                            protection, retire);
                                        credential->clear();
                                        auto result = std::make_shared<Pending>(Pending{
                                            std::move(transfer), binding, protection, retire});
                                        resolve->call(rt, offer(rt, result));
                                    } catch (...) {
                                        credential->clear();
                                        if (!transferEntered) {
                                            if (retire.attempt->files &&
                                                (retire.attempt->files->unclosedAuthentication ||
                                                 retire.attempt->files->unclosedScratch)) {
                                                retire.holder->holdFailedAuthentication(
                                                    [attempt = retire.attempt] {
                                                        auto &files = *attempt->files;
                                                        if (files.unclosedAuthentication &&
                                                            orot::closePhysical(
                                                                files.unclosedAuthentication) !=
                                                                SQLITE_OK)
                                                            return false;
                                                        if (files.unclosedScratch &&
                                                            ![files.unclosedScratch
                                                                    removeAfterClose])
                                                            return false;
                                                        files.unclosedScratch = nil;
                                                        return true;
                                                    });
                                            }
                                            retire(); // No original SQLite handle opened.
                                        }
                                        reject->call(rt, jsi::String::createFromAscii(
                                                             rt, "Canonical database open failed"));
                                    }
                                })) {
                                credential->clear();
                                if (retire.owner->attempt == retire.attempt)
                                    retire.owner->attempt.reset();
                                reject->call(current,
                                             jsi::String::createFromAscii(
                                                 current, "Canonical database owner unavailable"));
                            }
                            return jsi::Value::undefined();
                        });
                    return rt.global()
                        .getPropertyAsFunction(rt, "Promise")
                        .callAsConstructor(rt, start);
                }));
    };
    install("__orotOpenReadyDatabase", false);
    install("__orotOpenPendingDatabase", true);
}
} // namespace orot::storage

void OrotInstallOfficialCanonicalDatabaseFactory(
    facebook::jsi::Runtime &runtime,
    const std::shared_ptr<orot::storage::CanonicalRuntimeHolder> &holder) {
    orot::storage::installOfficialFactory(runtime, holder);
}
