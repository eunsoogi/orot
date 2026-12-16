#define __STDC_WANT_LIB_EXT1__ 1
#import "CanonicalDatabaseFactory.h"
#include "CanonicalStartupCredentials.h"
#include "CanonicalStartupFile.h"
// The app links the pinned SQLCipher pod. Its private declaration uses the pod build flag.
#ifndef OP_SQLITE_USE_SQLCIPHER
#define OP_SQLITE_USE_SQLCIPHER 1
#endif
#include "../../node_modules/@op-engineering/op-sqlite/cpp/OrotCanonicalLocalOpen.hpp"
#include <sqlite3.h>
#include <string.h>
#include "CanonicalStartupOffer.h"

// The pinned SQLCipher amalgamation reuses a passphrase derivation for the same
// file, salt and key in this process only. This drops every derived key.
extern "C" void orot_sqlcipher_forget_derived_keys(void);

using namespace facebook;

namespace {
// Main actor lifecycle writes this word. A lock or scene loss permanently
// invalidates the receipt held by an in-flight credential or open operation.
std::atomic<uint64_t> protectionEpoch{0};
std::mutex protectionPublicationMutex;

struct CanonicalStartupAttempt {};

struct AppCanonicalRuntime {
    bool required = false;
    std::shared_ptr<const CanonicalStartupAttempt> attempt;
};

struct RetireCanonicalAttempt {
    std::shared_ptr<AppCanonicalRuntime> owner;
    std::shared_ptr<const CanonicalStartupAttempt> attempt;
    std::shared_ptr<opsqlite::OrotLocalRuntimeHolder> holder;

    void operator()() const {
        if (owner->attempt != attempt || holder->canonicalOwner())
            return;
        holder->releaseRetiredCanonicalAttempt();
        owner->attempt.reset();
    }
};

template <typename Callback>
jsi::Function noArgumentMethod(jsi::Runtime &runtime, const char *name, Callback callback) {
    return jsi::Function::createFromHostFunction(
        runtime, jsi::PropNameID::forAscii(runtime, name), 0,
        [callback = std::move(callback)](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *,
                                         size_t count) -> jsi::Value {
            if (count != 0)
                throw std::runtime_error("Canonical bootstrap accepts no caller-supplied options");
            return callback(rt);
        });
}

jsi::Object offer(jsi::Runtime &runtime, const std::shared_ptr<Pending> &pending,
                  const RetireCanonicalAttempt &retire) {
    const auto &holder = retire.holder;
    jsi::Object result(runtime);
    result.setProperty(runtime, "raw", jsi::Value(runtime, pending->transfer.facade));
    result.setProperty(runtime, "isCurrent",
                       noArgumentMethod(runtime, "isCurrent", [pending](jsi::Runtime &) {
                           return jsi::Value(pending->current());
                       }));
    result.setProperty(runtime, "publish",
                       noArgumentMethod(runtime, "publish", [pending, holder](jsi::Runtime &rt) {
                           const auto liveProtection = [] { return protectionEpoch.load(); };
                           if (!pending->binding.marker)
                               return jsi::Value(pending->completeMarkerless(
                                   holder, protectionPublicationMutex, liveProtection));
                           auto verified = pending->transfer.publication->finishVerifiedOnExecutor(
                               rt, pending->transfer.facade,
                               [pending](sqlite3 *database) { return pending->verify(database); });
                           if (!verified)
                               return jsi::Value(false);
                           return jsi::Value(pending->publishProtected(
                               holder, *verified, protectionPublicationMutex, liveProtection));
                       }));
    result.setProperty(
        runtime, "releaseAfterClose",
        noArgumentMethod(runtime, "releaseAfterClose", [pending, retire](jsi::Runtime &rt) {
            if (!pending->transfer.publication->physicalCloseConfirmedOnExecutor(
                    rt, pending->transfer.facade))
                return jsi::Value(false);
            retire();
            return jsi::Value(true);
        }));
    return result;
}
} // namespace

void OrotSetCanonicalStartupProtected(BOOL available) {
    std::lock_guard lock(protectionPublicationMutex);
    // A derived database key never outlives protected-data or scene availability.
    if (!available)
        orot_sqlcipher_forget_derived_keys();
    const auto epoch = protectionEpoch.load();
    if (static_cast<bool>(epoch & 1) != static_cast<bool>(available))
        protectionEpoch.store(epoch + 1);
}

// Linked by the native app. The pinned driver's own install method passes its
// already-bound runtime holder. No registry lookup or foreign executor can
// supply a second handle after this factory consumes the native reservation.
__attribute__((used, visibility("default"))) void OrotInstallCanonicalDatabaseFactory(
    jsi::Runtime &runtime, const std::shared_ptr<opsqlite::OrotLocalRuntimeHolder> &holder) {
    auto owner = std::make_shared<AppCanonicalRuntime>();
    // Lets a full data clear or restore drop derived keys. It returns nothing.
    runtime.global().setProperty(
        runtime, "__orotForgetDerivedDatabaseKeys",
        noArgumentMethod(runtime, "__orotForgetDerivedDatabaseKeys", [](jsi::Runtime &) {
            orot_sqlcipher_forget_derived_keys();
            return jsi::Value::undefined();
        }));
    const auto install = [&](const char *name, bool firstInstall) {
        runtime.global().setProperty(
            runtime, name,
            noArgumentMethod(
                runtime, name, [holder, owner, firstInstall](jsi::Runtime &rt) -> jsi::Value {
                    if (owner->attempt)
                        throw std::runtime_error(
                            "The canonical database factory was already reserved");
                    const auto epoch = protectionEpoch.load();
                    if ((epoch & 1) == 0) {
                        if (owner->required || firstInstall)
                            throw std::runtime_error("Canonical database protection unavailable");
                        return jsi::Value::null();
                    }
                    const auto marker = orot::startup::readMarker();
                    if (firstInstall &&
                        (!marker || marker->state != orot::startup::MarkerState::pending))
                        throw std::runtime_error("Canonical first-run marker unavailable");
                    auto key = orot::startup::readKey();
                    if (!key) {
                        if (firstInstall || owner->required)
                            throw std::runtime_error("Canonical database key unavailable");
                        return jsi::Value::null();
                    }
                    // A retired or rejected native attempt must never switch to the
                    // generic opener on the next call, even if protection is now lost.
                    const bool previouslyRequired = owner->required;
                    owner->required = true;
                    auto attempt = std::make_shared<const CanonicalStartupAttempt>();
                    owner->attempt = attempt;
                    const RetireCanonicalAttempt retire{owner, attempt, holder};
                    const StartupBinding binding{marker, orot::startup::fingerprint(*key)};
                    auto credential = std::make_shared<StartupCredential>(std::move(*key));
                    auto protection = [epoch] { return protectionEpoch.load() == epoch; };
                    auto promise = rt.global().getPropertyAsFunction(rt, "Promise");
                    auto start = jsi::Function::createFromHostFunction(
                        rt, jsi::PropNameID::forAscii(rt, "open"), 2,
                        [holder, credential, protection, retire, binding, firstInstall,
                         previouslyRequired](jsi::Runtime &current, const jsi::Value &,
                                             const jsi::Value *args, size_t count) -> jsi::Value {
                            if (count != 2)
                                throw std::runtime_error(
                                    "Canonical database continuation unavailable");
                            auto resolve = std::make_shared<jsi::Function>(
                                args[0].getObject(current).getFunction(current));
                            auto reject = std::make_shared<jsi::Function>(
                                args[1].getObject(current).getFunction(current));
                            if (!holder->requestCanonicalTransfer([credential, protection, resolve,
                                                                   reject, retire, binding,
                                                                   firstInstall,
                                                                   previouslyRequired](
                                                                      auto &opening) {
                                    auto &rt = opening.runtime();
                                    try {
                                        std::optional<PendingFiles> files;
                                        try {
                                            if (!protection() || !binding.isCurrent())
                                                throw std::runtime_error(
                                                    "Canonical startup owner retired");
                                            if (!binding.marker) {
                                                auto path =
                                                    orot::startup::databasePath(opening.folder());
                                                const auto identity =
                                                    orot::startup::markerlessFileIdentity(path);
                                                if (!identity || orot::startup::hasSidecars(path)) {
                                                    // This branch proved no native handle was
                                                    // opened.
                                                    retire();
                                                    if (!previouslyRequired)
                                                        retire.owner->required = false;
                                                    if (previouslyRequired)
                                                        throw std::runtime_error(
                                                            "Canonical file unavailable");
                                                    resolve->call(rt, jsi::Value::null());
                                                    return;
                                                }
                                                files.emplace(
                                                    PendingFiles{std::move(path), *identity});
                                            } else if (binding.marker->state ==
                                                       orot::startup::MarkerState::pending) {
                                                auto path =
                                                    orot::startup::databasePath(opening.folder());
                                                if (firstInstall)
                                                    orot::startup::reserveFreshFile(path);
                                                const auto identity =
                                                    orot::startup::protectPendingFiles(path);
                                                files.emplace(
                                                    PendingFiles{std::move(path), identity});
                                            }
                                        } catch (...) {
                                            // No SQLite handle has been opened by this attempt.
                                            retire();
                                            throw;
                                        }
                                        auto transfer = orot::startup::traceSQLCipherOpen([&] {
                                            return opsqlite::beginCanonicalLocalOnExecutor(
                                                opening, credential->bytes, protection, retire);
                                        });
                                        credential->clear();
                                        auto pending = std::make_shared<Pending>(
                                            Pending{std::move(transfer), protection, binding,
                                                    std::move(files)});
                                        if (!binding.marker) {
                                            try {
                                                if (!pending->checkExisting(rt))
                                                    throw std::runtime_error(
                                                        "Existing database authentication failed");
                                            } catch (...) {
                                                pending->transfer.facade
                                                    .getPropertyAsFunction(rt,
                                                                           "_closeOwnedPhysical")
                                                    .call(rt);
                                                if (pending->transfer.publication
                                                        ->physicalCloseConfirmedOnExecutor(
                                                            rt, pending->transfer.facade))
                                                    retire();
                                                throw;
                                            }
                                        }
                                        resolve->call(rt, offer(rt, pending, retire));
                                        orot::startup::traceStartup(
                                            orot::startup::StartupEvent::offerResolved);
                                    } catch (...) {
                                        credential->clear();
                                        reject->call(rt, jsi::String::createFromAscii(
                                                             rt, "Canonical database open failed"));
                                    }
                                })) {
                                credential->clear();
                                reject->call(current,
                                             jsi::String::createFromAscii(
                                                 current, "Canonical database owner unavailable"));
                            }
                            return jsi::Value::undefined();
                        });
                    return promise.callAsConstructor(rt, std::move(start));
                }));
    };
    install("__orotOpenReadyDatabase", false);
    install("__orotOpenPendingDatabase", true);
}
