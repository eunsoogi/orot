#import "LocalMedGemmaPublicLiteratureWorker.h"

#if defined(OROT_LITERT_TYPED_PRODUCT_ADMISSION) && OROT_LITERT_TYPED_PRODUCT_ADMISSION
#include "LocalMedGemmaPublicLiteratureWorkerQueue.h"

#include <algorithm>
#include <atomic>
#include <chrono>
#include <thread>

@interface OrotLocalMedGemmaTypedSelectionWitness (OrotPublicLiteratureCurrent)
- (BOOL)isCurrent;
@end

namespace orot::litert {
using namespace std::chrono_literals;
using Clock = std::chrono::steady_clock;
using Capture = TypedRetainedOffer::CaptureStatus;
using Begin = TypedNativeContinuation::BeginStatus;
using Finish = TypedFinalReplay::Status;

// Quarantined typed work owns the sole native supplier slot until drained.
static std::atomic_bool worker_slot{false};

class PublicLiteratureNativeWorker final {
  public:
    PublicLiteratureNativeWorker(OrotLocalMedGemmaTypedSelectionWitness *selection,
                                 PublicLiteratureNativeProgram program, PublicLiteratureOffer offer,
                                 PublicLiteratureFinished finished)
        : selection_(selection), program_(std::move(program)), offer_(std::move(offer)),
          finished_(std::move(finished)) {}

    bool Current() { return !queue_.Stopped() && [selection_ isCurrent]; }

    bool Complete(uint64_t generation, uint64_t call, NativePublicLiteratureCompletion completion) {
        return Current() && queue_.Submit(generation, call, std::move(completion));
    }

    void Cancel() {
        queue_.Stop();
        // This witness uses its own atomic retirement; no supplier or UIKit
        // call is made on the caller thread.
        [selection_ retire];
    }

    void Run() noexcept {
        @autoreleasepool {
            auto outcome = PublicLiteratureWorkerOutcome::kUnavailable;
            std::shared_ptr<TypedNativeContinuation> continuation;
            std::shared_ptr<TypedFinalReplay> quarantine;
            try {
                outcome = RunOriginal(continuation, quarantine);
            } catch (...) {
                // Product result remains unavailable; receiver ownership still drains below.
            }
            if (!Current())
                outcome = PublicLiteratureWorkerOutcome::kCancelled;
            queue_.Stop();
            // A verified replay transferred and deleted the receipt. Keep
            // the original scene witness live for Graph to publish its result.
            if (outcome == PublicLiteratureWorkerOutcome::kVerifiedStop)
                continuation.reset();
            else
                [selection_ retire];
            // A verified stop already deleted the original receiver. Release the
            // slot before the callback can enqueue a successor. Unconfirmed
            // cleanup still owns the physical supplier until it drains.
            const bool verifiedReleased =
                outcome == PublicLiteratureWorkerOutcome::kVerifiedStop && !quarantine;
            if (verifiedReleased)
                worker_slot.store(false, std::memory_order_release);
            // Report at most once. This callback stages the result; only
            // the exact runtime owner may present it. It must never block.
            try {
                finished_(outcome);
            } catch (...) {
            }
            finished_ = {};
            offer_ = {};
            if (verifiedReleased)
                return; // A successor may already own the slot.
            auto retryDelay = 1s;
            while (!CleanupOriginal(continuation, quarantine)) {
                // A supplier with unconfirmed drain retains its callback and
                // engine on this original thread. No cross-worker teardown.
                std::this_thread::sleep_for(retryDelay);
                retryDelay = std::min(retryDelay * 2, 30s);
            }
        }
        worker_slot.store(false, std::memory_order_release);
    }

  private:
    PublicLiteratureWorkerOutcome
    RunOriginal(std::shared_ptr<TypedNativeContinuation> &continuation,
                std::shared_ptr<TypedFinalReplay> &quarantine) {
        using Outcome = PublicLiteratureWorkerOutcome;
        if (!Current())
            return Outcome::kCancelled;
        const auto deadline = Clock::now() + 90s;
        auto started = BeginSelectedLocalMedGemmaTypedTurn(
            selection_, program_.max_tokens, program_.compiled_caption.c_str(),
            program_.approved_schema.c_str(), program_.owned_prompt.c_str(),
            program_.first_callback, std::move(program_.first_cookie));
        continuation = std::move(started.second);
        if (started.first != Begin::kStarted || !continuation || !Current() ||
            continuation->Capture() != Capture::kAwait)
            return Outcome::kUnavailable;

        TypedNativeContinuation::Pending pending{};
        if (!continuation->CopyPendingView(pending) ||
            pending.tool != "europe-pmc-publication-search" ||
            !queue_.Await(pending.generation, pending.call) || !Current())
            return Outcome::kUnavailable;
        // Do not retain borrowed supplier string views across a callback.
        offer_({pending.generation, pending.call, pending.receiver,
                std::string(pending.canonical_arguments)});
        auto completion = queue_.Take(deadline, [this] { return Current(); });
        if (!completion || !Current())
            return Outcome::kUnavailable;
        auto proof = *completion;
        const auto result = ResumeSelectedPublicLiteratureTurn(
            selection_, continuation, std::move(*completion), program_.decoder, quarantine);
        return result == Finish::kReady && Current() && proof.Current() && Clock::now() < deadline
                   ? Outcome::kVerifiedStop
                   : Outcome::kUnavailable;
    }

    bool CleanupOriginal(std::shared_ptr<TypedNativeContinuation> &continuation,
                         std::shared_ptr<TypedFinalReplay> &quarantine) noexcept {
        if (quarantine && !quarantine->RetryCleanup())
            return false;
        quarantine.reset();
        if (!continuation)
            return true;
        const auto retired = CloseSelectedLocalMedGemmaTypedTurn(selection_, continuation);
        if (retired == TypedRetainedOffer::Retirement::kRetainForCleanup)
            return false;
        continuation.reset();
        return true;
    }

    OrotLocalMedGemmaTypedSelectionWitness *const selection_;
    PublicLiteratureNativeProgram program_;
    PublicLiteratureOffer offer_;
    PublicLiteratureFinished finished_;
    PublicLiteratureWorkerQueue<NativePublicLiteratureCompletion> queue_;
};

PublicLiteratureWorker StartPublicLiteratureNativeWorker(
    OrotLocalMedGemmaTypedSelectionWitness *selection, PublicLiteratureNativeProgram program,
    PublicLiteratureOffer offer, PublicLiteratureFinished finished) noexcept {
    if (!selection || ![selection isCurrent] || !offer || !finished || !program.first_callback ||
        !program.first_cookie || !program.decoder_owner || !program.decoder.context ||
        !program.decoder.accept || !program.decoder.seal || program.owned_prompt.empty() ||
        program.approved_schema.empty() || program.compiled_caption.empty())
        return {};
    if (worker_slot.exchange(true, std::memory_order_acq_rel))
        return {};
    try {
        auto worker = std::make_shared<PublicLiteratureNativeWorker>(
            selection, std::move(program), std::move(offer), std::move(finished));
        std::thread([worker] { worker->Run(); }).detach();
        return worker;
    } catch (...) {
        worker_slot.store(false, std::memory_order_release);
        [selection retire];
        return {};
    }
}

bool CompletePublicLiteratureNativeWorker(const PublicLiteratureWorker &worker, uint64_t generation,
                                          uint64_t call,
                                          NativePublicLiteratureCompletion result) noexcept {
    return worker && worker->Complete(generation, call, std::move(result));
}

void CancelPublicLiteratureNativeWorker(const PublicLiteratureWorker &worker) noexcept {
    if (worker)
        worker->Cancel();
}
} // namespace orot::litert
#endif
