#pragma once

#include "CanonicalConnectionOwner.hpp"
#include "CanonicalRuntimeHolder.hpp"
#include <jsi/jsi.h>

namespace orot::storage {
namespace jsi = facebook::jsi;

// A native state can only be installed by the app-owned native factory.
// Its exact shared connection distinguishes another facade on the same runtime.
class CanonicalFacadeState final : public jsi::NativeState {
  public:
    explicit CanonicalFacadeState(std::shared_ptr<CanonicalConnectionOwner> owner)
        : owner(std::move(owner)) {}
    const std::shared_ptr<CanonicalConnectionOwner> owner;
};

class CanonicalLocalOwnership final {
  public:
    bool isOpen() const {
        const auto owner = owner_.lock();
        return owner && owner->live() && current_() && (!useProtected_ || (useProtected_() & 1));
    }

    CanonicalLocalOwnership requiringProtectionForUse(std::function<uint64_t()> check) const {
        auto guarded = *this;
        guarded.useProtected_ = std::move(check);
        return guarded;
    }

    std::shared_ptr<const OrotCanonicalRetirement::Subscription>
    observeRetirement(std::function<void()> enqueue) const {
        const auto owner = owner_.lock();
        if (!owner || !isOpen()) return {};
        auto subscription = owner->retirement()->subscribe(std::move(enqueue));
        return isOpen() ? subscription : nullptr;
    }

    bool belongsToFacadeOnExecutor(jsi::Runtime &runtime, const jsi::Object &facade) const {
        return isOpen() && exactFacade(runtime, facade);
    }

    bool withProtectedReadFence(const std::function<bool(sqlite3 *)> &read) const {
        const auto owner = owner_.lock();
        if (!owner || !read || !isOpen()) return false;
        const auto epoch = useProtected_ ? useProtected_() : 0;
        return owner->withProtectedReadFence([&] {
            return isOpen() && (!useProtected_ || ((epoch & 1) && useProtected_() == epoch));
        }, read);
    }

  private:
    friend class CanonicalRuntimeHolder;
    friend class CanonicalLocalPublication;
    CanonicalLocalOwnership(jsi::Runtime &runtime,
                            const std::shared_ptr<CanonicalConnectionOwner> &owner,
                            CanonicalRuntimeHolder::StillCurrent current)
        : runtime_(&runtime), owner_(owner), current_(std::move(current)) {}

    bool exactFacade(jsi::Runtime &runtime, const jsi::Object &facade) const {
        if (&runtime != runtime_ || !facade.hasNativeState<CanonicalFacadeState>(runtime)) return false;
        const auto owner = owner_.lock();
        return owner && facade.getNativeState<CanonicalFacadeState>(runtime)->owner == owner;
    }

    jsi::Runtime *const runtime_;
    const std::weak_ptr<CanonicalConnectionOwner> owner_;
    const CanonicalRuntimeHolder::StillCurrent current_;
    std::function<uint64_t()> useProtected_;
};

inline bool CanonicalRuntimeHolder::publishCanonicalOwner(
    std::shared_ptr<const CanonicalLocalOwnership> owner) {
    std::lock_guard lock(ownerMutex_);
    if (!gate_->current() || !owner || !owner->isOpen() || canonicalOwner_) return false;
    const auto connection = owner->owner_.lock();
    if (!connection || canonicalConnection_ != connection) return false;
    canonicalOwner_ = std::move(owner);
    return true;
}

inline bool CanonicalRuntimeHolder::holdCanonicalConnection(
    std::shared_ptr<CanonicalConnectionOwner> owner, std::function<void()> queueClose) {
    std::lock_guard lock(ownerMutex_);
    // Retention is not publication. A protection/runtime retirement can race
    // the just-completed native open; still retain that exact pointer until
    // physical close, while publishCanonicalOwner refuses the stale gate.
    if (!gate_->requested.load() || !owner || !queueClose || canonicalConnection_) return false;
    canonicalConnection_ = std::move(owner);
    queueCanonicalClose_ = std::move(queueClose);
    return true;
}

inline void CanonicalRuntimeHolder::releaseRetiredCanonicalAttempt() {
    std::lock_guard lock(ownerMutex_);
    if (canonicalOwner_ || (canonicalConnection_ && !canonicalConnection_->physicallyClosed())) return;
    canonicalConnection_.reset();
    queueCanonicalClose_ = {};
    gate_->requested.store(false);
}

inline void CanonicalRuntimeHolder::retire() noexcept {
    std::shared_ptr<CanonicalConnectionOwner> connection;
    std::function<void()> queueClose;
    std::vector<Auxiliary> auxiliary;
    {
        std::lock_guard lock(ownerMutex_);
        if (gate_->retired.exchange(true)) return;
        auto expected = Gate::Phase::Queued;
        if (gate_->phase.compare_exchange_strong(expected, Gate::Phase::Idle))
            gate_->requested.store(false); // Exact queued callback never entered.
        connection = canonicalConnection_;
        queueClose = queueCanonicalClose_;
        auxiliary = auxiliary_;
    }
    for (const auto &entry : auxiliary) {
        entry.owner->retire();
        try { entry.close(); } catch (...) {}
    }
    if (progress_) progress_();
    if (!connection) return;
    connection->retire();
    if (queueClose) {
        try { queueClose(); } catch (...) {
            // Never claim physical close after failing to schedule it.
        }
    }
}

inline bool CanonicalRuntimeHolder::retiredPhysicalStateConfirmed() const {
    std::lock_guard lock(ownerMutex_);
    if (!gate_->retired.load() || gate_->phase.load() != Gate::Phase::Idle || auxiliaryOpening_ != 0) return false;
    // A spent reservation without an original connection may still own an
    // unclosed authentication scratch; only its actual retirement can release it.
    if (std::any_of(auxiliary_.begin(), auxiliary_.end(), [](const auto &entry) { return !entry.owner->physicallyClosed(); })) return false;
    return canonicalConnection_ ? canonicalConnection_->physicallyClosed() : !gate_->requested.load();
}

inline bool CanonicalRuntimeHolder::holdAuxiliaryConnection(
    std::shared_ptr<CanonicalConnectionOwner> owner, std::function<void()> queueClose) {
    std::lock_guard lock(ownerMutex_);
    if (!owner || !queueClose) return false;
    std::erase_if(auxiliary_, [](const auto &entry) { return entry.owner->physicallyClosed(); });
    auxiliary_.push_back(Auxiliary{std::move(owner), std::move(queueClose)});
    // Retain even if retirement raced the native open; the caller closes it
    // without returning a stale facade to JS.
    return gate_->current();
}

inline void CanonicalRuntimeHolder::holdFailedAuthentication(std::function<bool()> retry) {
    std::lock_guard lock(ownerMutex_);
    authenticationRetry_ = std::move(retry);
}

inline bool CanonicalRuntimeHolder::retryFailedAuthentication() {
    {
        std::lock_guard lock(ownerMutex_);
        if (gate_->phase.load() != Gate::Phase::Idle || !authenticationRetry_) return false;
        if (!authenticationRetry_()) return false;
        authenticationRetry_ = {};
        gate_->requested.store(false);
    }
    if (progress_) progress_();
    return true;
}

inline void CanonicalRuntimeHolder::retryRetiredClose() {
    std::function<void()> queueClose;
    std::vector<Auxiliary> auxiliary;
    {
        std::lock_guard lock(ownerMutex_);
        if (!gate_->retired.load() || gate_->phase.load() != Gate::Phase::Idle) return;
        if (canonicalConnection_ && !canonicalConnection_->physicallyClosed()) queueClose = queueCanonicalClose_;
        auxiliary = auxiliary_;
    }
    if (queueClose) queueClose();
    for (const auto &entry : auxiliary) if (!entry.owner->physicallyClosed()) entry.close();
    retryFailedAuthentication();
}

// This is the existing startup publication state machine, independent of the
// old driver. The close callback belongs to the app's exact worker owner.
class CanonicalLocalPublication final {
  public:
    CanonicalLocalPublication(CanonicalRuntimeHolder::Opening &opening,
                              const std::shared_ptr<CanonicalConnectionOwner> &owner,
                              std::function<bool()> protection, std::function<void()> close)
        : ownership_(opening.runtime(), owner, opening.currentWitness()),
          protection_(std::move(protection)), close_(std::move(close)) {}
    ~CanonicalLocalPublication() { retire(); }
    CanonicalLocalPublication(const CanonicalLocalPublication &) = delete;
    CanonicalLocalPublication &operator=(const CanonicalLocalPublication &) = delete;

    std::optional<CanonicalLocalOwnership>
    finishVerifiedOnExecutor(jsi::Runtime &runtime, jsi::Object &facade,
                             const std::function<bool(sqlite3 *)> &verify) {
        auto state = State::pending;
        if (!state_.compare_exchange_strong(state, State::verifying)) return {};
        const auto exact = [&] { return protection_() && ownership_.belongsToFacadeOnExecutor(runtime, facade); };
        try {
            const auto owner = ownership_.owner_.lock();
            if (owner && verify && exact() && owner->verifyOnExecutor(exact, verify) && exact()) {
                state = State::verifying;
                if (state_.compare_exchange_strong(state, State::published)) return ownership_;
            }
        } catch (...) {
            retire();
            throw;
        }
        retire();
        return {};
    }

    bool physicalCloseConfirmedOnExecutor(jsi::Runtime &runtime, const jsi::Object &facade) const {
        const auto owner = ownership_.owner_.lock();
        return owner && ownership_.exactFacade(runtime, facade) && owner->physicallyClosed();
    }

    void retire() {
        auto state = state_.load();
        while (state == State::pending || state == State::verifying) {
            if (state_.compare_exchange_weak(state, State::retired)) {
                close_();
                return;
            }
        }
    }

  private:
    CanonicalLocalOwnership ownership_;
    const std::function<bool()> protection_;
    const std::function<void()> close_;
    enum class State { pending, verifying, published, retired };
    std::atomic<State> state_{State::pending};
};

struct PendingCanonicalLocalTransfer {
    jsi::Object facade;
    std::unique_ptr<CanonicalLocalPublication> publication;
};

} // namespace orot::storage
