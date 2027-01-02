#pragma once

#include <cstddef>
#include <cstdint>
#include <limits>
#include <memory>
#include <mutex>
#include <optional>

namespace orot {

// One instance per exact OPDatabase lifetime, not per pathname or sqlite pointer.
// Its lock protects admission only: never retain it over SQLite or a JS await.
class AsyncTransactionSlot final {
  public:
    class Token final {
        friend class AsyncTransactionSlot;
        Token() = default;
    };

    using Lease = std::shared_ptr<const Token>;
    enum class Intent { Commit, Rollback };

    // Bind the foreign/direct operation before putting it on the worker queue.
    bool enterUnscoped() {
        std::lock_guard guard(lock_);
        if (phase_ != Phase::Idle || unscoped_ == std::numeric_limits<std::size_t>::max())
            return false;
        ++unscoped_;
        return true;
    }

    void leaveUnscoped() {
        std::lock_guard guard(lock_);
        if (unscoped_ != 0)
            --unscoped_;
    }

    Lease reserveBegin() {
        std::lock_guard guard(lock_);
        if (phase_ != Phase::Idle || unscoped_ != 0)
            return {};
        owner_ = Lease(new Token);
        phase_ = Phase::Beginning;
        return owner_;
    }

    bool startBegin(const Lease &lease) {
        std::lock_guard guard(lock_);
        if (!owns(lease) || phase_ != Phase::Beginning)
            return false;
        phase_ = Phase::Starting;
        return true;
    }

    bool completeBegin(const Lease &lease, bool opened, bool unchanged) {
        std::lock_guard guard(lock_);
        if (!owns(lease) || phase_ != Phase::Starting)
            return false;
        if (opened && unchanged) {
            phase_ = Phase::Open;
            return true;
        }
        clear(!opened && unchanged ? Phase::Idle : Phase::Retired);
        return false;
    }

    std::optional<std::uint64_t> submit(const Lease &lease) {
        std::lock_guard guard(lock_);
        if (!owns(lease) || phase_ != Phase::Open ||
            next_ == std::numeric_limits<std::uint64_t>::max())
            return {};
        return next_++;
    }

    bool startJob(const Lease &lease, std::uint64_t sequence) {
        std::lock_guard guard(lock_);
        if (!owns(lease) || (phase_ != Phase::Open && phase_ != Phase::Sealed) || running_ ||
            sequence != done_ || sequence >= next_)
            return false;
        running_ = true;
        return true;
    }

    bool completeJob(const Lease &lease, std::uint64_t sequence, bool transactionStillOpen) {
        std::lock_guard guard(lock_);
        if (!owns(lease) || !running_ || sequence != done_)
            return false;
        if (!transactionStillOpen) {
            clear(Phase::Retired);
            return false;
        }
        running_ = false;
        ++done_;
        return true;
    }

    // Explicit synchronous control cannot wait for JS or worker settlements.
    // Reject without sealing if the original unsupported call would have to wait.
    bool seal(const Lease &lease, Intent intent, bool synchronous = false) {
        std::lock_guard guard(lock_);
        if (!owns(lease) || phase_ != Phase::Open || (synchronous && done_ != next_))
            return false;
        intent_ = intent;
        phase_ = Phase::Sealed;
        return true;
    }

    std::optional<Intent> startTerminal(const Lease &lease) {
        std::lock_guard guard(lock_);
        if (!owns(lease) || phase_ != Phase::Sealed || running_ || done_ != next_)
            return {};
        phase_ = Phase::Settling;
        return intent_;
    }

    // This belongs only to the native execute-terminal path. Use its actual
    // control result with an unchanged autocommit witness, never a JS boolean.
    bool completeTerminal(const Lease &lease, bool positivelySettled) {
        std::lock_guard guard(lock_);
        if (!owns(lease) || phase_ != Phase::Settling)
            return false;
        clear(positivelySettled ? Phase::Idle : Phase::Retired);
        return positivelySettled;
    }

    // The owning close path must separately drain native work before freeing the
    // handle. Retirement immediately revokes both late tasks and late receipts.
    void retire() {
        std::lock_guard guard(lock_);
        clear(Phase::Retired);
    }

  private:
    enum class Phase { Idle, Beginning, Starting, Open, Sealed, Settling, Retired };

    bool owns(const Lease &lease) const { return owner_ && owner_ == lease; }

    void clear(Phase phase) {
        phase_ = phase;
        owner_.reset();
        running_ = false;
        next_ = 0;
        done_ = 0;
    }

    std::mutex lock_;
    Phase phase_ = Phase::Idle;
    Lease owner_;
    std::size_t unscoped_ = 0;
    std::uint64_t next_ = 0;
    std::uint64_t done_ = 0;
    bool running_ = false;
    Intent intent_ = Intent::Rollback;
};

} // namespace orot
