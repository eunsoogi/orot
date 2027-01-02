#pragma once

#include "CanonicalConnectionOwner.hpp"
#include "CanonicalRuntimeHolder.hpp"
#include <algorithm>

namespace orot::storage {
inline bool
CanonicalRuntimeHolder::holdCanonicalConnection(std::shared_ptr<CanonicalConnectionOwner> owner,
                                                std::function<void()> queueClose) {
    std::lock_guard lock(ownerMutex_);
    // Retention is not publication. A protection/runtime retirement can race
    // the just-completed native open; still retain that exact pointer until
    // physical close, while publishCanonicalOwner refuses the stale gate.
    if (!gate_->requested.load() || !owner || !queueClose || canonicalConnection_)
        return false;
    canonicalConnection_ = std::move(owner);
    queueCanonicalClose_ = std::move(queueClose);
    return true;
}

inline void CanonicalRuntimeHolder::releaseRetiredCanonicalAttempt() {
    std::lock_guard lock(ownerMutex_);
    if (canonicalOwner_ || (canonicalConnection_ && !canonicalConnection_->physicallyClosed()))
        return;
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
        if (gate_->retired.exchange(true))
            return;
        auto expected = Gate::Phase::Queued;
        if (gate_->phase.compare_exchange_strong(expected, Gate::Phase::Idle))
            gate_->requested.store(false); // Exact queued callback never entered.
        connection = canonicalConnection_;
        queueClose = queueCanonicalClose_;
        auxiliary = auxiliary_;
    }
    for (const auto &entry : auxiliary) {
        entry.owner->retire();
        try {
            entry.close();
        } catch (...) {
        }
    }
    if (progress_)
        progress_();
    if (!connection)
        return;
    connection->retire();
    if (queueClose) {
        try {
            queueClose();
        } catch (...) {
            // Never claim physical close after failing to schedule it.
        }
    }
}

inline bool CanonicalRuntimeHolder::retiredPhysicalStateConfirmed() const {
    std::lock_guard lock(ownerMutex_);
    if (!gate_->retired.load() || gate_->phase.load() != Gate::Phase::Idle ||
        auxiliaryOpening_ != 0)
        return false;
    // A spent reservation without an original connection may still own an
    // unclosed authentication scratch; only its actual retirement can release it.
    if (std::any_of(auxiliary_.begin(), auxiliary_.end(),
                    [](const auto &entry) { return !entry.owner->physicallyClosed(); }))
        return false;
    return canonicalConnection_ ? canonicalConnection_->physicallyClosed()
                                : !gate_->requested.load();
}

inline bool
CanonicalRuntimeHolder::holdAuxiliaryConnection(std::shared_ptr<CanonicalConnectionOwner> owner,
                                                std::function<void()> queueClose) {
    std::lock_guard lock(ownerMutex_);
    if (!owner || !queueClose)
        return false;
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
        if (gate_->phase.load() != Gate::Phase::Idle || !authenticationRetry_)
            return false;
        if (!authenticationRetry_())
            return false;
        authenticationRetry_ = {};
        gate_->requested.store(false);
    }
    if (progress_)
        progress_();
    return true;
}

inline void CanonicalRuntimeHolder::retryRetiredClose() {
    std::function<void()> queueClose;
    std::vector<Auxiliary> auxiliary;
    {
        std::lock_guard lock(ownerMutex_);
        if (!gate_->retired.load() || gate_->phase.load() != Gate::Phase::Idle)
            return;
        if (canonicalConnection_ && !canonicalConnection_->physicallyClosed())
            queueClose = queueCanonicalClose_;
        auxiliary = auxiliary_;
    }
    if (queueClose)
        queueClose();
    for (const auto &entry : auxiliary)
        if (!entry.owner->physicallyClosed())
            entry.close();
    retryFailedAuthentication();
}

} // namespace orot::storage
