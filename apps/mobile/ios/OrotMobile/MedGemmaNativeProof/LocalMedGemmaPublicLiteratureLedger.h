#pragma once

// Included only by the typed installed native worker; never exported to RN.
#include "LocalMedGemmaTypedRetainedOffer.h"
#include "LocalMedGemmaTypedResultRecipient.h"

#include <atomic>
#include <cstddef>
#include <memory>
#include <mutex>
#include <string>
#include <string_view>
#include <thread>

namespace orot::litert {

// Private native counterpart of the already validated Graph one-shot take.
// The handoff must own original consent and source publication, not a JS
// assertion. Its callbacks are worker-safe and may not enter UIKit or JSI.
struct NativePublicLiteratureCompletion {
    std::shared_ptr<const void> retained;
    bool (*current)(const void *) noexcept = nullptr;
    bool (*take)(const void *, const OrotToolReceiverV2 *, uint64_t generation, uint64_t call,
                 std::string_view canonical_arguments, std::string &) noexcept = nullptr;

    bool Current() const noexcept { return retained && current && current(retained.get()); }
};

class PublicLiteratureReplayLedger final {
  public:
    using Lease = std::shared_ptr<PublicLiteratureReplayLedger>;

    static Lease Create(TypedFinalReplayOwner owner, const LiteRtLmEngine *engine,
                        std::shared_ptr<const void> installed_turn) {
        if (!engine || !installed_turn || !owner.Current())
            return {};
        return Lease(
            new PublicLiteratureReplayLedger(std::move(owner), engine, std::move(installed_turn)),
            ReleaseInstance);
    }

    OrotToolOwnerV2 Port() noexcept {
        return {this, owner_.generation, Retain, Release, MayCreate, ConversationCurrent, Consume};
    }

    bool Issue(OrotToolReceiverV2 *receiver, uint64_t call, uint64_t generation,
               std::string_view tool, std::string_view args,
               NativePublicLiteratureCompletion approved, TypedNativeReplayPermit &out) noexcept {
        const TypedResultRecipient recipient{receiver, generation, call, tool, args};
        if (!OnOriginalWorker() || issued_ || !recipient.Valid() ||
            generation != owner_.generation || tool != kPublicLiteratureTool || !Current() ||
            !approved.Current() || !approved.take)
            return false;

        // Once this exact operation attempts to acquire its native completion,
        // it may not replay a different result or retry using a replacement.
        issued_ = true;
        try {
            std::string value;
            if (!approved.take(approved.retained.get(), receiver, generation, call, args, value) ||
                value.empty() || value.size() > 65536 || value.front() != '{' ||
                !approved.Current() || !Current())
                return false;
            result_ = std::move(value);
            arguments_.assign(args);
            approved_ = std::move(approved);
            receiver_ = receiver;
            call_ = call;
            publication_bound_.store(true, std::memory_order_release);
            if (!Current())
                return false;
            out = {receiver, call, generation, &permit_, kPublicLiteratureTool, arguments_};
            return true;
        } catch (...) {
            return false;
        }
    }

    bool PublicationCurrent() const noexcept { return Current(); }

    void Revoke() noexcept { revoked_.store(true, std::memory_order_release); }

  private:
    static constexpr std::string_view kPublicLiteratureTool = "europe-pmc-publication-search";
    const TypedFinalReplayOwner owner_;
    const LiteRtLmEngine *const engine_;
    const std::shared_ptr<const void> installed_turn_;
    const std::thread::id worker_ = std::this_thread::get_id();
    std::atomic_uint32_t owners_{1};
    std::atomic_bool revoked_{false};
    std::atomic_bool publication_bound_{false};
    mutable std::atomic<const LiteRtLmConversation *> conversation_{nullptr};

    // Original worker only. The receiver retains this context through native
    // replay cleanup/quarantine; borrowed result bytes never move after issue.
    std::string arguments_;
    std::string result_;
    NativePublicLiteratureCompletion approved_;
    const OrotToolReceiverV2 *receiver_ = nullptr;
    uint64_t call_ = 0;
    const unsigned char permit_ = 0;
    bool issued_ = false;
    bool consumed_ = false;

    PublicLiteratureReplayLedger(TypedFinalReplayOwner owner, const LiteRtLmEngine *engine,
                                 std::shared_ptr<const void> installed_turn)
        : owner_(std::move(owner)), engine_(engine), installed_turn_(std::move(installed_turn)) {}

    bool OnOriginalWorker() const noexcept { return worker_ == std::this_thread::get_id(); }
    bool Current() const noexcept {
        return !revoked_.load(std::memory_order_acquire) && owner_.Current() &&
               (!publication_bound_.load(std::memory_order_acquire) || approved_.Current()) &&
               !revoked_.load(std::memory_order_acquire);
    }

    static void Retain(void *context) noexcept {
        static_cast<PublicLiteratureReplayLedger *>(context)->owners_.fetch_add(
            1, std::memory_order_relaxed);
    }

    static void Release(void *context) noexcept {
        ReleaseInstance(static_cast<PublicLiteratureReplayLedger *>(context));
    }

    static void ReleaseInstance(PublicLiteratureReplayLedger *self) noexcept {
        if (self->owners_.fetch_sub(1, std::memory_order_acq_rel) == 1)
            delete self;
    }

    static bool MayCreate(const void *context, uint64_t generation,
                          const LiteRtLmEngine *engine) noexcept {
        const auto &self = *static_cast<const PublicLiteratureReplayLedger *>(context);
        return self.OnOriginalWorker() && engine == self.engine_ &&
               generation == self.owner_.generation && self.Current();
    }

    static bool ConversationCurrent(const void *context, uint64_t generation,
                                    const LiteRtLmConversation *conversation) noexcept {
        const auto &self = *static_cast<const PublicLiteratureReplayLedger *>(context);
        if (!conversation || generation != self.owner_.generation || !self.Current())
            return false;
        auto *exact = self.conversation_.load(std::memory_order_acquire);
        if (!exact && self.OnOriginalWorker()) {
            self.conversation_.compare_exchange_strong(exact, conversation,
                                                       std::memory_order_acq_rel);
            exact = self.conversation_.load(std::memory_order_acquire);
        }
        return exact == conversation && self.Current();
    }

    static bool Consume(void *context, const void *permit, const OrotToolReceiverV2 *receiver,
                        uint64_t generation, uint64_t call, const char *tool, const char *args,
                        const char **bytes, size_t *size) noexcept {
        if (!bytes || !size)
            return false;
        *bytes = nullptr;
        *size = 0;
        auto &self = *static_cast<PublicLiteratureReplayLedger *>(context);
        if (!self.OnOriginalWorker() || !self.issued_ || self.consumed_ ||
            permit != &self.permit_ || !tool || !args)
            return false;
        const TypedResultRecipient expected{self.receiver_, self.owner_.generation, self.call_,
                                            kPublicLiteratureTool, self.arguments_};
        if (!expected.Matches({receiver, generation, call, tool, args}) || !self.Current() ||
            !self.approved_.Current())
            return false;
        self.consumed_ = true;
        *bytes = self.result_.data();
        *size = self.result_.size();
        return true;
    }
};
} // namespace orot::litert
