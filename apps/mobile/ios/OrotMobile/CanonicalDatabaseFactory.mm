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
#include "CanonicalStartupSchema.h"

using namespace facebook;

namespace {
// Main actor lifecycle writes this word. A lock or scene loss permanently
// invalidates the receipt held by an in-flight credential or open operation.
std::atomic<uint64_t> protectionEpoch{0};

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

struct Pending {
    opsqlite::PendingCanonicalLocalTransfer transfer;
    opsqlite::ProtectionCheck protectedNow;
};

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
                           return jsi::Value(pending->protectedNow());
                       }));
    result.setProperty(
        runtime, "publish",
        noArgumentMethod(runtime, "publish", [pending, holder](jsi::Runtime &rt) {
            auto verified = pending->transfer.publication->finishVerifiedOnExecutor(
                rt, pending->transfer.facade, [](sqlite3 *database) {
                    return orot::startup::readMarker() == orot::startup::Marker::ready &&
                           orot::verifyCommittedSetup(database);
                });
            if (!verified)
                return jsi::Value(false);
            return jsi::Value(holder->publishCanonicalOwner(
                std::make_shared<const opsqlite::CanonicalLocalOwnership>(std::move(*verified))));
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
                    if (firstInstall && marker != orot::startup::Marker::pending)
                        throw std::runtime_error("Canonical first-run marker unavailable");
                    auto key = marker ? orot::startup::readKey() : std::nullopt;
                    if (!key) {
                        if (firstInstall)
                            throw std::runtime_error("Canonical first-run key unavailable");
                        return jsi::Value::null();
                    }
                    // A retired or rejected native attempt must never switch to the
                    // generic opener on the next call, even if protection is now lost.
                    owner->required = true;
                    auto attempt = std::make_shared<const CanonicalStartupAttempt>();
                    owner->attempt = attempt;
                    const RetireCanonicalAttempt retire{owner, attempt, holder};
                    auto credential = std::make_shared<StartupCredential>(std::move(*key));
                    auto protection = [epoch] { return protectionEpoch.load() == epoch; };
                    auto promise = rt.global().getPropertyAsFunction(rt, "Promise");
                    auto start = jsi::Function::createFromHostFunction(
                        rt, jsi::PropNameID::forAscii(rt, "open"), 2,
                        [holder, credential, protection, retire,
                         firstInstall](jsi::Runtime &current, const jsi::Value &,
                                       const jsi::Value *args, size_t count) -> jsi::Value {
                            if (count != 2)
                                throw std::runtime_error(
                                    "Canonical database continuation unavailable");
                            auto resolve = std::make_shared<jsi::Function>(
                                args[0].getObject(current).getFunction(current));
                            auto reject = std::make_shared<jsi::Function>(
                                args[1].getObject(current).getFunction(current));
                            if (!holder->requestCanonicalTransfer([credential, protection, resolve,
                                                                   reject, retire,
                                                                   firstInstall](auto &opening) {
                                    auto &rt = opening.runtime();
                                    try {
                                        if (firstInstall) {
                                            try {
                                                if (!protection() ||
                                                    orot::startup::readMarker() !=
                                                        orot::startup::Marker::pending)
                                                    throw std::runtime_error(
                                                        "Canonical first-run owner retired");
                                                StartupCredential currentKey(
                                                    orot::startup::readKey().value_or(
                                                        std::string{}));
                                                if (!protection() ||
                                                    currentKey.bytes != credential->bytes)
                                                    throw std::runtime_error(
                                                        "Canonical first-run key changed");
                                                orot::startup::reserveFreshFile(opening.folder());
                                            } catch (...) {
                                                // No SQLite handle has been opened by this attempt.
                                                retire();
                                                throw;
                                            }
                                        }
                                        auto transfer = opsqlite::beginCanonicalLocalOnExecutor(
                                            opening, credential->bytes, protection, retire);
                                        credential->clear();
                                        auto pending = std::make_shared<Pending>(
                                            Pending{std::move(transfer), protection});
                                        resolve->call(rt, offer(rt, pending, retire));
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
