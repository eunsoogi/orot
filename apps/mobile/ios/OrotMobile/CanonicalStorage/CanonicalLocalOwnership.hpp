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
        if (!owner || !isOpen())
            return {};
        auto subscription = owner->retirement()->subscribe(std::move(enqueue));
        return isOpen() ? subscription : nullptr;
    }

    bool belongsToFacadeOnExecutor(jsi::Runtime &runtime, const jsi::Object &facade) const {
        return isOpen() && exactFacade(runtime, facade);
    }

    bool withProtectedReadFence(const std::function<bool(sqlite3 *)> &read) const {
        const auto owner = owner_.lock();
        if (!owner || !read || !isOpen())
            return false;
        const auto epoch = useProtected_ ? useProtected_() : 0;
        return owner->withProtectedReadFence(
            [&] {
                return isOpen() && (!useProtected_ || ((epoch & 1) && useProtected_() == epoch));
            },
            read);
    }

  private:
    friend class CanonicalRuntimeHolder;
    friend class CanonicalLocalPublication;
    CanonicalLocalOwnership(jsi::Runtime &runtime,
                            const std::shared_ptr<CanonicalConnectionOwner> &owner,
                            CanonicalRuntimeHolder::StillCurrent current)
        : runtime_(&runtime), owner_(owner), current_(std::move(current)) {}

    bool exactFacade(jsi::Runtime &runtime, const jsi::Object &facade) const {
        if (&runtime != runtime_ || !facade.hasNativeState<CanonicalFacadeState>(runtime))
            return false;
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
    if (!gate_->current() || !owner || !owner->isOpen() || canonicalOwner_)
        return false;
    const auto connection = owner->owner_.lock();
    if (!connection || canonicalConnection_ != connection)
        return false;
    canonicalOwner_ = std::move(owner);
    return true;
}

} // namespace orot::storage

#include "CanonicalRuntimeConnections.hpp"

namespace orot::storage {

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
        if (!state_.compare_exchange_strong(state, State::verifying))
            return {};
        const auto exact = [&] {
            return protection_() && ownership_.belongsToFacadeOnExecutor(runtime, facade);
        };
        try {
            const auto owner = ownership_.owner_.lock();
            if (owner && verify && exact() && owner->verifyOnExecutor(exact, verify) && exact()) {
                state = State::verifying;
                if (state_.compare_exchange_strong(state, State::published))
                    return ownership_;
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
