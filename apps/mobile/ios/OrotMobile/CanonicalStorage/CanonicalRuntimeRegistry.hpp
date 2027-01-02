#pragma once
#include "CanonicalLocalOwnership.hpp"
#include <vector>

namespace orot::storage {

// The process owns one canonical database path. Runtime replacement must not
// create a second physical owner while an old runtime still has a statement,
// opening attempt, or authentication scratch. This retains native owners only;
// it never stores or derives a database key.
class CanonicalRuntimeRegistry final {
  public:
    using Token = std::shared_ptr<const char>;
    Token token() const { return std::make_shared<const char>(0); }

    void activate(const Token &token, std::shared_ptr<CanonicalRuntimeHolder> holder) {
        std::shared_ptr<CanonicalRuntimeHolder> previous;
        {
            std::lock_guard guard(lock_);
            if (active_)
                retired_.push_back(previous = std::move(active_));
            active_ = std::move(holder);
            token_ = token;
            waiting_ = {};
        }
        if (previous)
            previous->retire();
    }

    void retire(const Token &token) {
        std::shared_ptr<CanonicalRuntimeHolder> previous;
        {
            std::lock_guard guard(lock_);
            if (token_ != token)
                return;
            if (active_)
                retired_.push_back(previous = std::move(active_));
            token_.reset();
            waiting_ = {};
        }
        if (previous)
            previous->retire();
    }

    bool admit(const Token &token) {
        std::vector<std::shared_ptr<CanonicalRuntimeHolder>> retry;
        {
            std::lock_guard guard(lock_);
            if (token_ != token || !active_)
                return false;
            prune();
            if (retired_.empty())
                return true;
            retry = retired_;
        }
        // Reattempt only the exact unfinished physical retirement; retrying
        // never grants the new runtime permission while close is outstanding.
        for (const auto &owner : retry)
            owner->retryRetiredClose();
        return false;
    }

    bool whenAdmitted(const Token &token, std::function<void()> continuation) {
        std::vector<std::shared_ptr<CanonicalRuntimeHolder>> retry;
        bool ready = false;
        {
            std::lock_guard guard(lock_);
            if (token_ != token || !active_ || waiting_)
                return false;
            prune();
            ready = retired_.empty();
            if (!ready) {
                waiting_ = std::move(continuation);
                retry = retired_;
            }
        }
        if (ready)
            continuation();
        else
            for (const auto &owner : retry)
                owner->retryRetiredClose();
        return true;
    }

    // Actual close/retirement completion drives the retained native opening.
    // No fixed timeout or user action grants a stale owner a successor.
    void notifyProgress() {
        std::function<void()> continuation;
        {
            std::lock_guard guard(lock_);
            prune();
            if (active_ && retired_.empty())
                continuation = std::move(waiting_);
        }
        if (continuation)
            continuation();
    }

  private:
    void prune() {
        std::erase_if(retired_,
                      [](const auto &owner) { return owner->retiredPhysicalStateConfirmed(); });
    }
    std::mutex lock_;
    Token token_;
    std::function<void()> waiting_;
    std::shared_ptr<CanonicalRuntimeHolder> active_;
    std::vector<std::shared_ptr<CanonicalRuntimeHolder>> retired_;
};

} // namespace orot::storage
