#include "LocalMedGemmaRuntimeLinkage.h"

#if defined(OROT_LITERT_PAIRED_CPU_V2_LINKED) || OROT_LITERT_SIGNED_V2_ORDINARY_WORKER
#import <Foundation/Foundation.h>
#include "LocalMedGemmaOrdinaryTurnWorker.h"
#include "LocalMedGemmaEngineLease.h"
#include "LocalMedGemmaOrdinaryReplyFrames.h"
#include "VerifiedStopV2Outcome.h"
#include <algorithm>
#include <chrono>
#include <cstring>
#include <thread>

namespace orot::model_install {
// Exact existing model-vault entry in LocalMedGemmaProtectedPreparationPort.mm.
std::unique_ptr<HeldRuntimeAsset> HoldOfficialMedGemmaForNativeTurn(RuntimeHashOwner);
} // namespace orot::model_install

namespace orot::litert {
namespace {
constexpr size_t maxInputBytes = 16 * 1024;
constexpr size_t maxTextBytes = 32 * 1024;
constexpr Tick workerBudget = 90'000'000'000;

struct Lifetime {
    model_install::RuntimeHashOwner witness;
    Tick deadline;
    bool retired = false;

    static bool Current(void *raw) {
        auto &self = *static_cast<Lifetime *>(raw);
        self.retired =
            self.retired || NativeContinuousNanos() >= self.deadline || !self.witness.current();
        return !self.retired;
    }
};

} // namespace

OrdinaryTurnResult RunOrdinaryLocalModelTurn(model_install::RuntimeHashOwner witness,
                                             std::string_view input, bool isMessageEnvelope) {
    using namespace ordinary_wire;
    const auto now = NativeContinuousNanos();
    OrdinaryTurnResult out{OrdinaryTurnResult::unavailable, {}};
    if (!witness.current() || !now || now > UINT64_MAX - workerBudget || input.empty() ||
        input.size() > maxInputBytes || input.find('\0') != std::string_view::npos)
        return out;

    @autoreleasepool {
        OrdinaryInput request;
        if (isMessageEnvelope) {
            NSData *data = [NSData dataWithBytes:input.data() length:input.size()];
            if (!DecodeEnvelope(data, request))
                return out;
        } else {
            NSString *user = [[NSString alloc] initWithBytes:input.data()
                                                      length:input.size()
                                                    encoding:NSUTF8StringEncoding];
            if (!user || !Encode(@{@"role" : @"user", @"content" : user}, request.turn))
                return out;
        }

        Lifetime lifetime{witness, now + workerBudget};
        const model_install::RuntimeHashOwner owner{&lifetime, Lifetime::Current};
        if (!request.tools.empty() && !LocalEngineLease::OwnsOrdinaryToolContinuationSetters())
            return out;
        auto installed = model_install::HoldOfficialMedGemmaForNativeTurn(owner);
        auto engine =
            LocalEngineLease::Open(std::move(installed), request.outputTokens, owner,
                                   request.system.empty() ? nullptr : request.system.c_str(),
                                   request.history.empty() ? nullptr : request.history.c_str(),
                                   request.tools.empty() ? nullptr : request.tools.c_str());
        if (!owner.current())
            return {OrdinaryTurnResult::cancelled, {}};
        if (!engine)
            return out;
        const auto beforeStart = NativeContinuousNanos();
        if (beforeStart >= lifetime.deadline)
            return {OrdinaryTurnResult::cancelled, {}};

        Reply decoded{request.offered};
        constexpr uint64_t workerOnly = 1;
        const Tick terminalBudget =
            std::min(lifetime.deadline - beforeStart, kVerifiedStopMaximumBudgetNs);
        VerifiedStopOutcome terminal(workerOnly, terminalBudget,
                                     {&decoded, Reply::Append, Reply::Seal});
        if (!owner.current())
            return {OrdinaryTurnResult::cancelled, {}};
        const auto started = terminal.Start(engine->TransferableLaneLease(), request.turn.c_str());
        if (terminal.WorkerTookNativeLease())
            (void)engine.release();
        if (started != LRStarted) {
            (void)terminal.Poll();
            if (!owner.current())
                return {OrdinaryTurnResult::cancelled, {}};
            return out;
        }
        for (;;) {
            if (!owner.current())
                terminal.Retire(workerOnly);
            const auto result = terminal.Poll();
            if (!owner.current()) {
                terminal.Retire(workerOnly);
                (void)terminal.Poll();
                return {OrdinaryTurnResult::cancelled, {}};
            }
            if (result == VerifiedStopOutcome::State::kPending) {
                std::this_thread::sleep_for(std::chrono::milliseconds(8));
                continue;
            }
            if (result == VerifiedStopOutcome::State::kQuarantined)
                (void)terminal.Poll();
            if (result != VerifiedStopOutcome::State::kReady)
                return out;
            struct Delivery {
                Reply &source;
                OrdinaryTurnResult &destination;
            } delivery{decoded, out};
            if (!terminal.Deliver(workerOnly, &delivery,
                                  [](void *raw) noexcept {
                                      auto &delivery = *static_cast<Delivery *>(raw);
                                      delivery.destination.verifiedReplyJSON =
                                          std::move(delivery.source.json);
                                  }) ||
                !owner.current())
                return {OrdinaryTurnResult::cancelled, {}};
            out.state = OrdinaryTurnResult::complete;
            return out;
        }
    }
}
} // namespace orot::litert
#endif
