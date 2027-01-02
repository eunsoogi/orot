#pragma once

#include "OrotCanonicalRetirement.hpp"
#include <ReactCommon/CallInvoker.h>
#include <atomic>
#include <functional>
#include <memory>
#include <mutex>
#include <string>
#include <vector>

namespace orot::storage {
class CanonicalLocalOwnership;
class CanonicalConnectionOwner;
/// Only the native module install captures this holder. It supplies an executor,
/// not database authority, to one trusted opt-in canonical boot request.
class CanonicalRuntimeHolder final {
  public:
    using Runtime = facebook::jsi::Runtime;
    using StillCurrent = std::function<bool()>;
    using Work = std::function<void(Runtime &, const StillCurrent &)>;
    using Invoker = facebook::react::CallInvoker;

    // Only constructed inside the actual executor callback. It cannot designate
    // an existing JSI object or be exported as a React grant.
    class Opening final {
      public:
        Runtime &runtime() const { return runtime_; }
        const std::shared_ptr<Invoker> &invoker() const { return invoker_; }
        const std::shared_ptr<std::atomic<bool>> &alive() const { return alive_; }
        bool current() const { return current_(); }
        StillCurrent currentWitness() const { return current_; }
        const std::string &folder() const { return folder_; }
        Opening(const Opening &) = delete;
        Opening &operator=(const Opening &) = delete;
        bool consume() { return !used_ && current() && (used_ = true); }

      private:
        friend class CanonicalRuntimeHolder;
        Opening(Runtime &runtime, const std::shared_ptr<Invoker> &invoker,
                const std::shared_ptr<std::atomic<bool>> &alive, const std::string &folder,
                StillCurrent current)
            : runtime_(runtime), invoker_(invoker), alive_(alive), folder_(folder),
              current_(std::move(current)) {}
        Runtime &runtime_;
        const std::shared_ptr<Invoker> &invoker_;
        const std::shared_ptr<std::atomic<bool>> &alive_;
        const std::string &folder_;
        StillCurrent current_;
        bool used_ = false;
    };
    using Transfer = std::function<void(Opening &)>;

    CanonicalRuntimeHolder(Runtime &runtime, std::shared_ptr<Invoker> invoker,
                           std::shared_ptr<std::atomic<bool>> alive, std::string folder,
                           std::function<bool()> processAdmission,
                           std::function<bool(std::function<void()>)> awaitProcessAdmission,
                           std::function<void()> progress)
        : processAdmission_(std::move(processAdmission)),
          awaitProcessAdmission_(std::move(awaitProcessAdmission)), progress_(std::move(progress)),
          native_folder_(std::move(folder)), executor_(std::move(invoker)),
          gate_(std::make_shared<Gate>(&runtime, std::move(alive))) {}

    /// True means queued, not admitted. Never return a JSI value off its runtime.
    bool requestOnce(Work work) {
        {
            std::lock_guard lock(ownerMutex_);
            if (!executor_ || !work || !gate_->current() ||
                gate_->phase.load() != Gate::Phase::Idle || gate_->requested.exchange(true))
                return false;
            gate_->phase.store(Gate::Phase::Queued);
        }
        const auto enter = [gate = gate_, executor = executor_, progress = progress_,
                            work = std::move(work)]() mutable {
            executor->invokeAsync([gate, progress, work = std::move(work)](Runtime &rt) {
                auto expected = Gate::Phase::Queued;
                if (!gate->phase.compare_exchange_strong(expected, Gate::Phase::Executing))
                    return;
                struct Finished {
                    std::shared_ptr<Gate> gate;
                    std::function<void()> progress;
                    ~Finished() {
                        gate->phase.store(Gate::Phase::Idle);
                        if (progress)
                            progress();
                    }
                } finished{gate, progress};
                if (&rt != gate->runtime || !gate->current()) {
                    gate->requested.store(false); // No native open entered this callback.
                    return;
                }
                work(rt, [gate] { return gate->current(); });
            });
        };
        if (awaitProcessAdmission_ && awaitProcessAdmission_(enter))
            return true;
        auto expected = Gate::Phase::Queued;
        if (gate_->phase.compare_exchange_strong(expected, Gate::Phase::Idle))
            gate_->requested.store(false);
        return false;
    }

    bool requestCanonicalTransfer(Transfer transfer) {
        if (!transfer)
            return false;
        return requestOnce(
            [executor = executor_, alive = gate_->alive, folder = native_folder_,
             transfer = std::move(transfer)](Runtime &rt, const StillCurrent &current) {
                Opening opening(rt, executor, alive, folder, current);
                transfer(opening);
            });
    }

    // Only the one native factory calls this after it proves that an
    // unpublished attempt never opened or that its exact handle physically closed.
    void releaseRetiredCanonicalAttempt();

    // Retain the exact native connection while startup is outstanding, even
    // if a runtime callback is dropped. The close callback queues physical close
    // on its existing serial owner, never on the caller's native thread.
    bool holdCanonicalConnection(std::shared_ptr<CanonicalConnectionOwner> owner,
                                 std::function<void()> queueClose);

    bool publishCanonicalOwner(std::shared_ptr<const CanonicalLocalOwnership> owner);

    std::shared_ptr<const CanonicalLocalOwnership> canonicalOwner() const {
        std::lock_guard lock(ownerMutex_);
        return gate_->current() ? canonicalOwner_ : nullptr;
    }

    void retire() noexcept;
    bool retiredPhysicalStateConfirmed() const;
    void retryRetiredClose();
    void holdFailedAuthentication(std::function<bool()> retry);
    bool retryFailedAuthentication();
    bool beginAuxiliaryOpen() {
        if (!processAdmission_ || !processAdmission_())
            return false;
        std::lock_guard lock(ownerMutex_);
        if (!gate_->current())
            return false;
        ++auxiliaryOpening_;
        return true;
    }
    void endAuxiliaryOpen() {
        std::lock_guard lock(ownerMutex_);
        --auxiliaryOpening_;
    }
    bool holdAuxiliaryConnection(std::shared_ptr<CanonicalConnectionOwner> owner,
                                 std::function<void()> queueClose);
    bool currentRuntime(Runtime &runtime) const {
        return &runtime == gate_->runtime && gate_->current();
    }
    StillCurrent currentWitness() const {
        return [gate = gate_] { return gate->current(); };
    }
    const std::shared_ptr<Invoker> &invoker() const { return executor_; }
    const std::function<void()> &progressWitness() const { return progress_; }
    const std::string &folder() const { return native_folder_; }

  private:
    struct Gate {
        Gate(Runtime *runtime, std::shared_ptr<std::atomic<bool>> alive)
            : runtime(runtime), alive(std::move(alive)) {}
        bool current() const noexcept { return alive && alive->load() && !retired.load(); }
        Runtime *const runtime; // Compare only; never dereference off the executor.
        const std::shared_ptr<std::atomic<bool>> alive;
        enum class Phase { Idle, Queued, Executing };
        std::atomic<Phase> phase{Phase::Idle};
        std::atomic<bool> requested{false};
        std::atomic<bool> retired{false};
    };
    const std::function<bool()> processAdmission_;
    const std::function<bool(std::function<void()>)> awaitProcessAdmission_;
    const std::function<void()> progress_;
    const std::string native_folder_;
    const std::shared_ptr<Invoker> executor_;
    const std::shared_ptr<Gate> gate_;
    mutable std::mutex ownerMutex_;
    std::shared_ptr<CanonicalConnectionOwner> canonicalConnection_;
    std::function<void()> queueCanonicalClose_;
    std::function<bool()> authenticationRetry_;
    struct Auxiliary {
        std::shared_ptr<CanonicalConnectionOwner> owner;
        std::function<void()> close;
    };
    std::vector<Auxiliary> auxiliary_;
    std::size_t auxiliaryOpening_ = 0;
    std::shared_ptr<const CanonicalLocalOwnership> canonicalOwner_;
};
} // namespace orot::storage
