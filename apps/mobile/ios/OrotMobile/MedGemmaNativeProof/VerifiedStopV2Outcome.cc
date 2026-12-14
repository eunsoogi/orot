#include "LocalMedGemmaRuntimeLinkage.h"

#if defined(OROT_LITERT_PAIRED_CPU_V2_LINKED) || OROT_LITERT_SIGNED_V2_ORDINARY_WORKER
#include "VerifiedStopV2Outcome.h"
#include <chrono>
#include <limits>
#ifdef __APPLE__
#include <mach/mach_time.h>
#endif

namespace orot::litert {
namespace {
constexpr auto kTickMax = std::numeric_limits<Tick>::max();
Tick BoundDeadline(Tick now, Tick budget) noexcept {
    if (budget == 0 || budget > kVerifiedStopMaximumBudgetNs || now >= kTickMax - budget) {
        return 0;
    }
    return now + budget;
}
void Erase(char *buffer, size_t size) noexcept {
    volatile char *cursor = buffer;
    while (size--)
        *cursor++ = 0;
}
} // namespace

Tick NativeContinuousNanos() noexcept {
#ifdef __APPLE__
    static const auto scale = [] {
        mach_timebase_info_data_t info{};
        if (mach_timebase_info(&info) != KERN_SUCCESS)
            return mach_timebase_info_data_t{};
        return info;
    }();
    if (scale.denom == 0 || scale.numer == 0)
        return kTickMax;
    const unsigned __int128 wide =
        static_cast<unsigned __int128>(mach_continuous_time()) * scale.numer / scale.denom;
    return wide >= kTickMax ? kTickMax : static_cast<Tick>(wide);
#else
    using namespace std::chrono;
    const auto n = duration_cast<nanoseconds>(steady_clock::now().time_since_epoch()).count();
    return n < 0 ? kTickMax : static_cast<Tick>(n);
#endif
}

VerifiedStopOutcome::VerifiedStopOutcome(uint64_t exact_owner, Tick budget_ns,
                                         StagedDecoder decoder, ClockRead clock) noexcept
    : clock_(clock ? clock : NativeContinuousNanos), owner_(exact_owner),
      worker_(std::this_thread::get_id()), deadline_(BoundDeadline(clock_(), budget_ns)),
      decoder_(decoder) {}

bool VerifiedStopOutcome::WorkerIsCurrent() const noexcept {
    return std::this_thread::get_id() == worker_;
}

void VerifiedStopOutcome::CheckDeadlineLocked() noexcept {
    if ((state_ == State::kPending || state_ == State::kReady) &&
        (!owner_ || !deadline_ || !decoder_.accept || !decoder_.seal || clock_() >= deadline_)) {
        state_ = engaged_ ? State::kQuarantined : State::kRejected;
    }
}

VerifiedStopOutcome::State VerifiedStopOutcome::TickCheck() noexcept {
    std::lock_guard guard(mutex_);
    CheckDeadlineLocked();
    return state_;
}

void VerifiedStopOutcome::Retire(uint64_t exact_owner) noexcept {
    std::lock_guard guard(mutex_);
    if (!exact_owner || exact_owner != owner_)
        return;
    if (state_ == State::kPending || state_ == State::kReady) {
        state_ = engaged_ ? State::kQuarantined : State::kRejected;
    }
}

LRStart VerifiedStopOutcome::Start(LRLease lease, const char *message) noexcept {
    if (!WorkerIsCurrent())
        return LRStartFailed;
    {
        std::lock_guard guard(mutex_);
        CheckDeadlineLocked();
        if (state_ != State::kPending || engaged_)
            return LRStartFailed;
        engaged_ = true;
    }
    const auto outcome = LRBeginVerifiedStopV2(lease, message, &token_);
    std::lock_guard guard(mutex_);
    CheckDeadlineLocked();
    if (outcome != LRStarted && state_ == State::kPending) {
        state_ = token_ ? State::kQuarantined : State::kRejected;
    }
    return outcome;
}

void VerifiedStopOutcome::CancelRetiredOnWorker() noexcept {
    if (!token_ || drain_started_)
        return;
    if (LRRetire(token_))
        (void)LRRequestNativeCancel(token_);
}

VerifiedStopOutcome::State VerifiedStopOutcome::Poll() noexcept {
    if (!WorkerIsCurrent())
        return State::kRejected;
    const auto first_state = TickCheck();
    if (first_state == State::kQuarantined)
        CancelRetiredOnWorker();
    if (first_state != State::kPending || !token_)
        return first_state;

    // Stage native copied frames before waiting. This never calls the decoder
    // under the lane/state lock, and raw scratch is erased on every iteration.
    auto consume = [&]() {
        for (;;) {
            if (TickCheck() != State::kPending)
                return LRPending;
            char bytes[4096]{};
            const LRPoll result = LRTake(token_, bytes, sizeof(bytes));
            const bool valid = result != LRChunk || (TickCheck() == State::kPending &&
                                                     decoder_.accept(decoder_.context, bytes));
            Erase(bytes, sizeof(bytes));
            if (!valid)
                return LRFailed;
            if (result != LRChunk)
                return result;
        }
    };
    const auto before_wait = consume();
    if (before_wait != LRPending) {
        Retire(owner_);
        return TickCheck();
    }
    if (!LRHasV2Terminal(token_) || drain_started_ || TickCheck() != State::kPending) {
        return TickCheck();
    }
    drain_started_ = true;
    // It is unsafe to interrupt this call or delete the conversation on timeout.
    // The watchdog is separate and retires admission, rather than waking this.
    if (!LRConfirmQuiescent(token_)) {
        Retire(owner_);
        return TickCheck();
    }
    if (TickCheck() != State::kPending)
        return TickCheck();
    if (consume() != LRFinished || !decoder_.seal(decoder_.context)) {
        Retire(owner_);
        return TickCheck();
    }
    if (TickCheck() != State::kPending)
        return TickCheck();
    // Backend is already fenced. If disposal fails, never manufacture release.
    if (!LRDisposeVerifiedStopV2(token_)) {
        Retire(owner_);
        return TickCheck();
    }
    std::lock_guard guard(mutex_);
    engaged_ = false;
    CheckDeadlineLocked();
    if (state_ == State::kPending)
        state_ = State::kReady;
    return state_;
}

bool VerifiedStopOutcome::Deliver(uint64_t exact_owner, void *context,
                                  void (*deliver)(void *) noexcept) noexcept {
    std::lock_guard guard(mutex_);
    CheckDeadlineLocked();
    if (!exact_owner || exact_owner != owner_ || !deliver || state_ != State::kReady) {
        return false;
    }
    state_ = State::kDelivered;
    deliver(context);
    return true;
}
} // namespace orot::litert
#endif
