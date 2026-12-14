#pragma once
#include <cstdint>
#include <mutex>
#include <thread>

extern "C" {
#include "LiteRTStreamLane.h"
LRStart LRBeginVerifiedStopV2(LRLease, const char *, uintptr_t *);
bool LRHasV2Terminal(uintptr_t);
bool LRDisposeVerifiedStopV2(uintptr_t);
}

namespace orot::litert {
using Tick = uint64_t;
inline constexpr Tick kVerifiedStopMaximumBudgetNs = 30ULL * 1000 * 1000 * 1000;
using ClockRead = Tick (*)() noexcept;
Tick NativeContinuousNanos() noexcept;

// Bounded native-only decoder. The caller owns all staged parsed objects.
// No app publication or durable writes from either function.
struct StagedDecoder {
    void *context;
    bool (*accept)(void *, const char *) noexcept;
    bool (*seal)(void *) noexcept;
};

// Construct/use Start and Poll only on the exclusive, off-callback worker.
// The independent owner/watchdog may call Retire/TickCheck while the worker
// is blocked in native start or wait. A fresh latch is required for each turn.
class VerifiedStopOutcome final {
  public:
    enum class State { kPending, kReady, kRejected, kQuarantined, kDelivered };
    VerifiedStopOutcome(uint64_t exact_owner, Tick budget_ns, StagedDecoder decoder,
                        ClockRead clock = NativeContinuousNanos) noexcept;
    LRStart Start(LRLease lease, const char *message) noexcept;
    State Poll() noexcept;
    bool WorkerTookNativeLease() const noexcept { return WorkerIsCurrent() && token_; }
    State TickCheck() noexcept;
    void Retire(uint64_t exact_owner) noexcept;

    // The receiving owner calls this for a synchronous, non-reentrant local
    // delivery only. Never pass an async DB write or another native action.
    // Durable commit needs its own current owner/transaction proof.
    bool Deliver(uint64_t exact_owner, void *context, void (*deliver)(void *) noexcept) noexcept;

  private:
    void CheckDeadlineLocked() noexcept;
    bool WorkerIsCurrent() const noexcept;
    void CancelRetiredOnWorker() noexcept;
    ClockRead clock_;
    const uint64_t owner_;
    const std::thread::id worker_;
    const Tick deadline_;
    const StagedDecoder decoder_;
    std::mutex mutex_;
    State state_ = State::kPending;
    uintptr_t token_ = 0; // worker only, no generic release owner
    bool engaged_ = false;
    bool drain_started_ = false;
};
} // namespace orot::litert
