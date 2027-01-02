#pragma once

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
            (attempt->files &&
             (attempt->files->unclosedAuthentication || attempt->files->unclosedScratch)))
            return;
        holder->releaseRetiredCanonicalAttempt();
        owner->attempt.reset();
    }
};

template <typename Callback>
jsi::Function noArgumentMethod(jsi::Runtime &rt, const char *name, Callback callback) {
    return jsi::Function::createFromHostFunction(
        rt, jsi::PropNameID::forAscii(rt, name), 0,
        [callback = std::move(callback)](jsi::Runtime &runtime, const jsi::Value &,
                                         const jsi::Value *, size_t count) -> jsi::Value {
            if (count)
                throw SqliteError(SQLITE_MISUSE);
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
               orot::verifyCommittedSetup(database) &&
               orot::startup::hasCurrentSettings(database) &&
               orot::startup::protectPendingFiles(files->path) == files->identity && current();
    }
};

jsi::Object offer(jsi::Runtime &rt, const std::shared_ptr<Pending> &pending) {
    jsi::Object object(rt);
    object.setProperty(rt, "raw", jsi::Value(rt, pending->transfer.facade));
    object.setProperty(rt, "isCurrent",
                       noArgumentMethod(rt, "isCurrent", [pending](jsi::Runtime &) {
                           return jsi::Value(pending->current());
                       }));
    object.setProperty(
        rt, "publish", noArgumentMethod(rt, "publish", [pending](jsi::Runtime &runtime) {
            auto verified = pending->transfer.publication->finishVerifiedOnExecutor(
                runtime, pending->transfer.facade,
                [pending](sqlite3 *db) { return pending->verify(db); });
            if (!verified)
                return jsi::Value(false);
            // Only the original pending marker may transition. The already-ready
            // and markerless installations retain their existing marker state.
            const auto &marker = pending->binding.marker;
            if (marker && marker->state == orot::startup::MarkerState::pending) {
                if (!pending->current() || !orot::startup::updatePendingMarker(*marker))
                    return jsi::Value(false);
            } else if (!pending->current())
                return jsi::Value(false);
#if defined(OROT_STARTUP_TEST_FILE_PROTECTION)
            OrotTestBeforeMarkerlessPublication();
#endif
            std::lock_guard lock(protectionPublicationMutex);
            return jsi::Value(pending->protectedNow() &&
                              pending->retire.holder->publishCanonicalOwner(
                                  std::make_shared<const CanonicalLocalOwnership>(
                                      verified->requiringProtectionForUse(
                                          [] { return protectionEpoch.load(); }))));
        }));
    object.setProperty(rt, "releaseAfterClose",
                       noArgumentMethod(rt, "releaseAfterClose", [pending](jsi::Runtime &runtime) {
                           if (!pending->transfer.publication->physicalCloseConfirmedOnExecutor(
                                   runtime, pending->transfer.facade))
                               return jsi::Value(false);
                           pending->retire();
                           return jsi::Value(true);
                       }));
    return object;
}

} // namespace
} // namespace orot::storage
