#pragma once

#include "LocalMedGemmaRuntimeLinkage.h"

#ifndef OROT_LITERT_REVIEWED_TYPED_RECEIVER_HEADER
#error "Typed retained owner requires the reviewed header"
#elif !OROT_LITERT_REVIEWED_TYPED_RECEIVER_HEADER
#error "Typed retained owner requires the reviewed header"
#endif
#ifndef OROT_LITERT_LLGUIDANCE_SIGNED_ATTESTATION
#error "Typed retained owner requires signed attestation"
#elif !OROT_LITERT_LLGUIDANCE_SIGNED_ATTESTATION
#error "Typed retained owner requires signed attestation"
#endif

#include "LocalMedGemmaTypedFinalReplay.h"
#include "LocalMedGemmaTypedReceiverTable.h"

#include <string>
#include <string_view>

namespace orot::litert {

// The existing native signed-package owner must supply this retained image witness.
// It is not a preference or JS account flag, and it grants no access to a source.
struct TypedSignedImageWitness {
    std::shared_ptr<const void> image;
    bool (*current)(const void *) noexcept;
    bool (*bind)(const void *, OrotLiteRTTypedReceiverV2Bindings *) noexcept;

    bool Current() const noexcept { return image && current && current(image.get()); }

    bool Bind(OrotLiteRTTypedReceiverV2Bindings &table) const noexcept {
        return bind && Current() && bind(image.get(), &table) && Current();
    }
};

// Carries an existing app ledger capability; identities here are correlation only,
// because the supplier consumes the actual opaque capability for its original offer.
struct TypedNativeReplayPermit {
    OrotToolReceiverV2 *receiver;
    uint64_t call;
    uint64_t generation;
    const void *opaque;
    std::string_view tool;
    std::string_view canonical_arguments;
};

class TypedRetainedOffer final {
  public:
    enum class CaptureStatus { kUnavailable, kAwait, kDrainedNoOffer, kKeepOriginalQuarantined };

    TypedRetainedOffer(const TypedRetainedOffer &) = delete;
    TypedRetainedOffer &operator=(const TypedRetainedOffer &) = delete;

    // Call only on the original native worker after an already-issued typed first send.
    // No engine/conversation is opened. The original owner keeps the sole receiver in its
    // stable slot until final replay transfer, or takes its existing native quarantine path.
    static CaptureStatus Capture(OrotToolReceiverV2 *&held, OrotToolReceiverV2 *expected,
                                 const TypedSignedImageWitness &image,
                                 const TypedFinalReplayOwner &owner,
                                 std::unique_ptr<TypedRetainedOffer> &out) noexcept {
        if (out || !held || held != expected || !owner.Current())
            return CaptureStatus::kUnavailable;
        OrotLiteRTTypedReceiverV2Bindings bindings{};
        if (!image.Bind(bindings) || !bindings.create || !bindings.start)
            return CaptureStatus::kUnavailable;
        const auto port = ReplayPort(bindings);
        if (!port.Valid())
            return CaptureStatus::kUnavailable;
        std::shared_ptr<const Scope> scope;
        try {
            scope = std::make_shared<const Scope>(Scope{image, owner});
        } catch (const std::bad_alloc &) {
            return CaptureStatus::kUnavailable;
        }
        if (!scope->Current())
            return CaptureStatus::kUnavailable;

        uint64_t call = 0;
        const char *name = nullptr;
        const char *args = nullptr;
        const auto outcome = port.wait(expected, &call, &name, &args);
        if (outcome == kOrotToolQuiescenceUnconfirmedV2)
            return CaptureStatus::kKeepOriginalQuarantined;
        if (outcome == kOrotToolDeniedV2 || outcome == kOrotToolAssistantNeedsFinalProofV2)
            return CaptureStatus::kDrainedNoOffer;
        if (outcome != kOrotToolAwaitV2)
            return CaptureStatus::kKeepOriginalQuarantined;
        if (!scope->Current() || held != expected || !call || !name || !args)
            return CaptureStatus::kDrainedNoOffer;

        constexpr size_t maxName = 128;
        constexpr size_t maxArgs = 16 * 1024;
        const auto nameSize = ::strnlen(name, maxName + 1);
        const auto argsSize = ::strnlen(args, maxArgs + 1);
        if (!nameSize || nameSize > maxName || !argsSize || argsSize > maxArgs)
            return CaptureStatus::kDrainedNoOffer;
        try {
            // Vendor strings are borrowed only until the next native operation.
            out.reset(new TypedRetainedOffer(&held, expected, call, port, std::move(scope),
                                             std::string(name, nameSize),
                                             std::string(args, argsSize)));
        } catch (const std::bad_alloc &) {
            return CaptureStatus::kDrainedNoOffer;
        }
        if (!out->scope_->Current()) {
            out.reset();
            return CaptureStatus::kDrainedNoOffer;
        }
        return CaptureStatus::kAwait;
    }

    uint64_t Call() const noexcept { return call_; }
    const std::string &Name() const noexcept { return name_; }
    const std::string &Arguments() const noexcept { return args_; }

    // Retirement is cleanup only: an expired scene can cancel its original receiver,
    // but cannot replay a value. Unknown drain or deletion leaves the same slot owned.
    enum class Retirement { kWrongSlot, kReleased, kRetainForCleanup };

    Retirement Retire(OrotToolReceiverV2 *&held) noexcept {
        if (worker_ != std::this_thread::get_id() || &held != slot_ || held != receiver_)
            return Retirement::kWrongSlot;
        spent_ = true;
        if (!retirement_quiescent_) {
            (void)port_.cancel(held);
            uint64_t pending = 0;
            const char *name = nullptr;
            const char *args = nullptr;
            const auto waited = port_.wait(held, &pending, &name, &args);
            retirement_quiescent_ = waited == kOrotToolDeniedV2 || waited == kOrotToolAwaitV2 ||
                                    waited == kOrotToolAssistantNeedsFinalProofV2;
        }
        if (!retirement_quiescent_ || !port_.destroy(held))
            return Retirement::kRetainForCleanup;
        held = nullptr;
        return Retirement::kReleased;
    }

    TypedFinalReplay::Status Resume(OrotToolReceiverV2 *&held,
                                    const TypedNativeReplayPermit &permit, StagedDecoder decoder,
                                    std::shared_ptr<TypedFinalReplay> &quarantine) noexcept {
        if (worker_ != std::this_thread::get_id() || spent_ || &held != slot_ ||
            held != receiver_ || permit.receiver != receiver_ || permit.call != call_ ||
            permit.generation != scope_->owner.generation || !permit.opaque || !scope_->Current() ||
            permit.tool != name_ || permit.canonical_arguments != args_)
            return TypedFinalReplay::Status::kRejected;
        spent_ = true;
        TypedFinalReplayOwner retained{scope_, permit.generation, Scope::Check};
        return TypedFinalReplay::Run(held, receiver_, call_, permit.opaque, port_,
                                     std::move(retained), decoder, quarantine);
    }

  private:
    struct Scope {
        TypedSignedImageWitness image;
        TypedFinalReplayOwner owner;

        bool Current() const noexcept { return image.Current() && owner.Current(); }

        static bool Check(const void *raw, uint64_t generation) noexcept {
            const auto &scope = *static_cast<const Scope *>(raw);
            return scope.owner.generation == generation && scope.Current();
        }
    };

    static TypedFinalReplayPort ReplayPort(const OrotLiteRTTypedReceiverV2Bindings &b) noexcept {
        return {b.replay,  b.cancel,  b.waitDrain, b.deleteQuiescent,
                b.isFinal, b.getText, b.getError};
    }

    TypedRetainedOffer(OrotToolReceiverV2 **slot, OrotToolReceiverV2 *receiver, uint64_t call,
                       TypedFinalReplayPort port, std::shared_ptr<const Scope> scope,
                       std::string name, std::string args) noexcept
        : slot_(slot), receiver_(receiver), call_(call), port_(port), scope_(std::move(scope)),
          name_(std::move(name)), args_(std::move(args)), worker_(std::this_thread::get_id()) {}

    OrotToolReceiverV2 **const slot_;
    OrotToolReceiverV2 *const receiver_;
    const uint64_t call_;
    const TypedFinalReplayPort port_;
    const std::shared_ptr<const Scope> scope_;
    const std::string name_;
    const std::string args_;
    const std::thread::id worker_;
    bool spent_ = false;
    bool retirement_quiescent_ = false; // original worker only
};

} // namespace orot::litert
