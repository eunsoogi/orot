#pragma once

#include "VerifiedStopV2Outcome.h"
#include "c/orot_tool_receiver_v2.h"

#include <array>
#include <cstring>
#include <memory>
#include <new>
#include <utility>

namespace orot::litert {

// Private edges from the same admitted image and serial worker. Nothing here resolves
// an address, opens a model/receiver, interprets a permission, or publishes a reply.
struct TypedFinalReplayPort {
    decltype(&litert_lm_orot_tool_receiver_replay_v2) replay;
    decltype(&litert_lm_orot_tool_receiver_cancel_v2) cancel;
    decltype(&litert_lm_orot_tool_receiver_wait_drain_v2) wait;
    decltype(&litert_lm_orot_tool_receiver_delete_quiescent_v2) destroy;
    decltype(&litert_lm_stream_chunk_is_final) is_final;
    decltype(&litert_lm_stream_chunk_get_text) get_text;
    decltype(&litert_lm_stream_chunk_get_error) get_error;

    bool Valid() const noexcept {
        return replay && cancel && wait && destroy && is_final && get_text && get_error;
    }
};

struct TypedFinalReplayOwner {
    // Retains the exact engine/install owner independently of the call's staged decoder.
    std::shared_ptr<const void> lifetime;
    uint64_t generation;
    bool (*current)(const void *, uint64_t) noexcept;

    bool Current() const noexcept {
        return lifetime && generation && current && current(lifetime.get(), generation);
    }
};

class TypedFinalReplay final {
  public:
    enum class Status { kRejected, kReady, kQuarantined };

    // 'held' is the caller's sole retained receiver for its already-drained tool offer.
    // Ownership transfers only after preflight; the opaque permit belongs to the preexisting
    // native ledger, and is used only synchronously by that exact receiver's replay edge.
    // A ready result is staged, never publication authority. The caller still owns its decoder.
    static Status Run(OrotToolReceiverV2 *&held, OrotToolReceiverV2 *expected, uint64_t call,
                      const void *permit, TypedFinalReplayPort port, TypedFinalReplayOwner owner,
                      StagedDecoder decoder,
                      std::shared_ptr<TypedFinalReplay> &quarantine) noexcept {
        if (quarantine || !held || held != expected || !call || !permit || !port.Valid() ||
            !owner.Current() || !decoder.context || !decoder.accept || !decoder.seal)
            return Status::kRejected;
        std::shared_ptr<TypedFinalReplay> self;
        try {
            self.reset(new TypedFinalReplay(port, std::move(owner)));
        } catch (const std::bad_alloc &) {
            return Status::kRejected;
        }
        if (!self->owner_.Current())
            return Status::kRejected;

        self->receiver_ = std::exchange(held, nullptr);
        // Until native deletion is proven, the borrowed callback cookie must remain valid
        // even if the surrounding bridge drops its reference to the quarantine slot.
        self->callback_hold_ = self;
        const bool started = port.replay(self->receiver_, call, permit, Receive, self.get());
        if (!started || !self->owner_.Current())
            (void)port.cancel(self->receiver_);

        uint64_t pending = 0;
        const char *name = nullptr;
        const char *args = nullptr;
        const auto waited = port.wait(self->receiver_, &pending, &name, &args);
        self->quiescent_ = IsQuiescent(waited);
        const bool clean = self->Close();
        if (!self->quiescent_) {
            self->Erase();
            quarantine = std::move(self);
            return Status::kQuarantined;
        }

        // The supplier's status is necessary but never substitutes for exact buffered assistant
        // frames, a clean final callback and the original decoder's structural/text checks.
        const bool ready = started && waited == kOrotToolAssistantNeedsFinalProofV2 && !pending &&
                           !name && !args && clean && self->owner_.Current();
        if (!self->Destroy()) {
            self->Erase();
            quarantine = std::move(self);
            return Status::kQuarantined;
        }
        const bool decoded = ready && self->owner_.Current() && self->Decode(decoder);
        self->Erase();
        return decoded && self->owner_.Current() ? Status::kReady : Status::kRejected;
    }

    // Cleanup only. The original serial worker may retire and retry quiescence; neither a
    // later true wait nor a new owner can turn a quarantined result into a ready result.
    bool RetryCleanup() noexcept {
        if (worker_ != std::this_thread::get_id() || !receiver_)
            return false;
        if (!quiescent_) {
            (void)port_.cancel(receiver_);
            uint64_t ignored_call = 0;
            const char *ignored_name = nullptr;
            const char *ignored_args = nullptr;
            quiescent_ =
                IsQuiescent(port_.wait(receiver_, &ignored_call, &ignored_name, &ignored_args));
        }
        return Destroy();
    }

  private:
    // Aligned with the original assistant frame decoder's 4096-byte bounds.
    static constexpr size_t kPacketLimit = 4096;
    static constexpr size_t kStorageLimit = 64 * 1024;
    static constexpr size_t kFrameLimit = 32;

    TypedFinalReplay(TypedFinalReplayPort port, TypedFinalReplayOwner owner) noexcept
        : port_(port), owner_(std::move(owner)), worker_(std::this_thread::get_id()) {}

    static bool IsQuiescent(OrotToolDrainV2 result) noexcept {
        return result == kOrotToolDeniedV2 || result == kOrotToolAwaitV2 ||
               result == kOrotToolAssistantNeedsFinalProofV2;
    }

    static void Receive(void *opaque, const LiteRtLmStreamChunk *chunk) {
        auto &self = *static_cast<TypedFinalReplay *>(opaque);
        std::lock_guard lock(self.mutex_);
        if (self.closed_ || self.bad_)
            return;
        bool final = false;
        const char *text = nullptr;
        const char *error = nullptr;
        const auto &port = self.port_;
        if (self.final_ || !chunk || port.is_final(chunk, &final) != kLiteRtLmStatusOk ||
            port.get_error(chunk, &error) != kLiteRtLmStatusOk || error ||
            port.get_text(chunk, &text) != kLiteRtLmStatusOk || (final ? text != nullptr : !text)) {
            self.bad_ = true;
            return;
        }
        if (final) {
            self.final_ = true;
            return;
        }
        const auto length = ::strnlen(text, kPacketLimit);
        if (!length || length == kPacketLimit || self.count_ == kFrameLimit ||
            length + 1 > kStorageLimit - self.bytes_) {
            self.bad_ = true;
            return;
        }
        self.offsets_[self.count_++] = self.bytes_;
        std::memcpy(self.frames_.data() + self.bytes_, text, length + 1);
        self.bytes_ += length + 1;
    }

    bool Close() noexcept {
        std::lock_guard lock(mutex_);
        closed_ = true;
        return final_ && !bad_ && count_;
    }

    bool Decode(StagedDecoder decoder) const noexcept {
        // Buffer is immutable after Close; the callback never calls the decoder or owner.
        for (size_t frame = 0; frame < count_; ++frame) {
            if (!owner_.Current() ||
                !decoder.accept(decoder.context, frames_.data() + offsets_[frame]))
                return false;
        }
        return owner_.Current() && decoder.seal(decoder.context);
    }

    void Erase() noexcept {
        volatile char *at = frames_.data();
        for (size_t n = 0; n < bytes_; ++n)
            at[n] = 0;
        bytes_ = 0;
        count_ = 0;
    }

    bool Destroy() noexcept {
        if (!quiescent_ || !receiver_ || !port_.destroy(receiver_))
            return false;
        receiver_ = nullptr;
        callback_hold_.reset();
        return true;
    }

    TypedFinalReplayPort port_;
    TypedFinalReplayOwner owner_;
    const std::thread::id worker_;
    OrotToolReceiverV2 *receiver_ = nullptr;
    std::shared_ptr<TypedFinalReplay> callback_hold_;
    bool quiescent_ = false; // worker only
    std::mutex mutex_;
    std::array<char, kStorageLimit> frames_{};
    std::array<size_t, kFrameLimit> offsets_{};
    size_t bytes_ = 0;
    size_t count_ = 0;
    bool final_ = false;
    bool bad_ = false;
    bool closed_ = false;
};

} // namespace orot::litert
