#pragma once

#include "LocalMedGemmaTypedSignedImageOwner.h"
#include "LocalMedGemmaPublicLiteratureLedger.h"

#include <atomic>
#include <string_view>

namespace orot::litert {

// A registration is not a tool grant. Only the native provider worker may own
// this object. It owns the sole receiver slot and never exports its table.
class TypedNativeContinuation final : public std::enable_shared_from_this<TypedNativeContinuation> {
  public:
    struct Pending {
        OrotToolReceiverV2 *receiver;
        uint64_t call;
        uint64_t generation;
        std::string_view tool;
        std::string_view canonical_arguments;
    };

    static std::shared_ptr<TypedNativeContinuation>
    Register(TypedFinalReplayOwner selected) noexcept {
#if !defined(OROT_LITERT_TYPED_PRODUCT_ADMISSION) || !OROT_LITERT_TYPED_PRODUCT_ADMISSION
        (void)selected;
        return {};
#else
        if (!selected.Current())
            return {};
        try {
            auto scope = std::make_shared<Scope>(std::move(selected));
            const auto guarded = scope->Guarded(scope);
            auto image = AcquireTypedSignedImageForWaiter(guarded);
            OrotLiteRTTypedReceiverV2Bindings table{};
            if (!image.Bind(table) || !table.create || !table.start || !guarded.Current())
                return {};
            return std::shared_ptr<TypedNativeContinuation>(
                new TypedNativeContinuation(std::move(scope), std::move(image), table));
        } catch (const std::bad_alloc &) {
            return {};
        }
#endif
    }

    TypedNativeContinuation(const TypedNativeContinuation &) = delete;
    TypedNativeContinuation &operator=(const TypedNativeContinuation &) = delete;

    enum class BeginStatus { kRejected, kStarted, kRetireRequired };

#if defined(OROT_LITERT_TYPED_PRODUCT_ADMISSION) && OROT_LITERT_TYPED_PRODUCT_ADMISSION
    // Native worker with the genuine committed choice and original tool ledger
    // only. Retain the exact installed engine even if replay enters quarantine.
    static std::pair<BeginStatus, std::shared_ptr<TypedNativeContinuation>>
    RegisterAndBeginInstalled(TypedFinalReplayOwner selected, int max_output_tokens,
                              const char *compiled_caption, const char *approved_schema,
                              const char *owned_prompt, LiteRtLmStreamCallback callback,
                              std::shared_ptr<void> cookie) noexcept;
#endif

  private:
    // Existing trusted app producer only. Its ledger callbacks still make every
    // create/current/consume decision; this class cannot mint a permit.
    BeginStatus Begin(LiteRtLmEngine *engine, const LiteRtLmSessionConfig *config,
                      OrotToolOwnerV2 ledger, const char *compiled_caption,
                      const char *approved_schema, const char *owned_prompt,
                      LiteRtLmStreamCallback callback, std::shared_ptr<void> cookie) noexcept {
        if (!OnWorker() || began_ || !Current() || !engine || !config || !ledger.context ||
            ledger.generation != scope_->original.generation || !ledger.retain || !ledger.release ||
            !ledger.may_create || !ledger.is_current || !ledger.consume || !compiled_caption ||
            !approved_schema || !owned_prompt || !callback || !cookie)
            return BeginStatus::kRejected;
        auto self = weak_from_this().lock();
        if (!self)
            return BeginStatus::kRejected;
        began_ = true;
        held_ = table_.create(engine, config, ledger, compiled_caption, approved_schema);
        if (!held_)
            return BeginStatus::kRejected;
        // The receiver and first callback must survive a dropped bridge until
        // the original worker confirms cleanup. No cross-worker vendor calls.
        live_hold_ = std::move(self);
        first_cookie_ = std::move(cookie);
        if (!Current() || !table_.start(held_, owned_prompt, callback, first_cookie_.get()))
            return BeginStatus::kRetireRequired;
        started_ = true;
        return BeginStatus::kStarted;
    }

  public:
    TypedRetainedOffer::CaptureStatus Capture() noexcept {
        if (!OnWorker() || captured_ || !held_ || !started_ || !Current())
            return TypedRetainedOffer::CaptureStatus::kUnavailable;
        captured_ = true;
        return TypedRetainedOffer::Capture(held_, held_, image_, scope_->Guarded(scope_), offer_);
    }

    // Borrowed only for synchronous read-dispatch correlation; do not retain
    // these views beyond the exact native offer's lifetime.
    bool CopyPendingView(Pending &out) const noexcept {
        if (!OnWorker() || !Current() || !offer_ || attempted_)
            return false;
        out = {held_, offer_->Call(), scope_->original.generation, offer_->Name(),
               offer_->Arguments()};
        return true;
    }

    TypedFinalReplay::Status
    ConsumePublicLiteratureResult(NativePublicLiteratureCompletion approved, StagedDecoder decoder,
                                  std::shared_ptr<TypedFinalReplay> &quarantine) noexcept {
        auto ledger = public_ledger_;
        Pending pending;
        TypedNativeReplayPermit permit;
        if (!ledger || !CopyPendingView(pending))
            return TypedFinalReplay::Status::kRejected;
        if (!ledger->Issue(pending.receiver, pending.call, pending.generation, pending.tool,
                           pending.canonical_arguments, std::move(approved), permit)) {
            Revoke();
            ledger->Revoke();
            return TypedFinalReplay::Status::kRejected;
        }
        return ConsumeApprovedResult(permit, decoder, quarantine);
    }

  private:
    TypedFinalReplay::Status
    ConsumeApprovedResult(const TypedNativeReplayPermit &native_permit, StagedDecoder decoder,
                          std::shared_ptr<TypedFinalReplay> &quarantine) noexcept {
        if (!OnWorker() || !Current() || !offer_ || attempted_)
            return TypedFinalReplay::Status::kRejected;
        attempted_ = true;
        const auto result = offer_->Resume(held_, native_permit, decoder, quarantine);
        // A consumed slot either finished or safely transferred into replay quarantine.
        if (!held_)
            ReleaseFirstPhase();
        return result;
    }

  public:
    // Off-worker revoke only flips the sticky admission bit. The original owner
    // must schedule CancelAndDrain on the worker; never call the vendor here.
    void Revoke() noexcept { scope_->revoked.store(true, std::memory_order_release); }

    bool MatchesGeneration(uint64_t generation) const noexcept {
        return generation && generation == scope_->original.generation;
    }

    TypedRetainedOffer::Retirement CancelAndDrain() noexcept {
        using Status = TypedRetainedOffer::Retirement;
        if (!OnWorker() || !held_)
            return Status::kWrongSlot;
        Revoke();
        if (offer_) {
            const auto result = offer_->Retire(held_);
            if (result == Status::kReleased)
                ReleaseFirstPhase();
            return result;
        }
        if (!quiescent_) {
            (void)table_.cancel(held_);
            uint64_t pending = 0;
            const char *name = nullptr;
            const char *args = nullptr;
            const auto waited = table_.waitDrain(held_, &pending, &name, &args);
            quiescent_ = waited == kOrotToolDeniedV2 || waited == kOrotToolAwaitV2 ||
                         waited == kOrotToolAssistantNeedsFinalProofV2;
        }
        if (!quiescent_ || !table_.deleteQuiescent(held_))
            return Status::kRetainForCleanup;
        held_ = nullptr;
        ReleaseFirstPhase();
        return Status::kReleased;
    }

  private:
    void ReleaseFirstPhase() noexcept {
        auto self = std::move(live_hold_);
        first_cookie_.reset();
    }

    struct Scope {
        explicit Scope(TypedFinalReplayOwner owner) noexcept : original(std::move(owner)) {}
        const TypedFinalReplayOwner original;
        std::atomic<bool> revoked{false};

        static bool Check(const void *raw, uint64_t generation) noexcept {
            const auto &self = *static_cast<const Scope *>(raw);
            return self.original.generation == generation &&
                   !self.revoked.load(std::memory_order_acquire) && self.original.Current() &&
                   !self.revoked.load(std::memory_order_acquire);
        }

        TypedFinalReplayOwner Guarded(std::shared_ptr<const Scope> lifetime) const noexcept {
            return {std::move(lifetime), original.generation, Check};
        }
    };

    TypedNativeContinuation(std::shared_ptr<Scope> scope, TypedSignedImageWitness image,
                            OrotLiteRTTypedReceiverV2Bindings table) noexcept
        : scope_(std::move(scope)), image_(std::move(image)), table_(table),
          worker_(std::this_thread::get_id()) {}

    bool OnWorker() const noexcept { return worker_ == std::this_thread::get_id(); }
    bool Current() const noexcept {
        return Scope::Check(scope_.get(), scope_->original.generation) && image_.Current();
    }

    const std::shared_ptr<Scope> scope_;
    const TypedSignedImageWitness image_;
    const OrotLiteRTTypedReceiverV2Bindings table_;
    const std::thread::id worker_;
    std::unique_ptr<TypedRetainedOffer> offer_;
    OrotToolReceiverV2 *held_ = nullptr;
    std::shared_ptr<TypedNativeContinuation> live_hold_;
    std::shared_ptr<void> first_cookie_;
    PublicLiteratureReplayLedger::Lease public_ledger_;
    bool began_ = false;
    bool started_ = false;
    bool quiescent_ = false;
    bool captured_ = false;
    bool attempted_ = false;
};

} // namespace orot::litert
