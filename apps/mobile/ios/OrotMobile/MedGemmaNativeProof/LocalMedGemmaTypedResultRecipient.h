#pragma once

#include <atomic>
#include <cstdint>
#include <memory>
#include <string>
#include <string_view>
#include <utility>

namespace orot::litert {

// Receiver-side correlation only. This borrows the worker's bound strings
// while comparing them; it never opens a receiver or authorizes a source.
struct TypedResultRecipient {
    const void *receiver;
    uint64_t generation;
    uint64_t call;
    std::string_view tool;
    std::string_view arguments;

    bool Valid() const noexcept {
        return receiver && generation && call && !tool.empty() && tool.size() <= 128 &&
               !arguments.empty() && arguments.size() <= 16384;
    }

    bool Matches(const TypedResultRecipient &other) const noexcept {
        return receiver == other.receiver && generation == other.generation && call == other.call &&
               tool == other.tool && arguments == other.arguments;
    }
};

// Private app-local vocabulary, distinct from a public-literature offer.
// Each identity is the exact native owner object, not an ID copied from a
// model or a bridge argument. A future signed same-realm factory must get
// these handles from the mounted scene and the authorized local source.
struct ProtectedLocalRecipientOwner {
    std::shared_ptr<const void> scene;
    std::shared_ptr<const void> request;
    std::shared_ptr<const void> source;
    std::shared_ptr<const void> revision;

    bool Valid() const noexcept { return scene && request && source && revision; }

    bool Matches(const ProtectedLocalRecipientOwner &other) const noexcept {
        return scene == other.scene && request == other.request && source == other.source &&
               revision == other.revision;
    }
};

class ProtectedLocalResultReceipt final {
  public:
    // Owned by the native source, not the requesting graph. Check must be
    // worker-safe and include the canonical protected read epoch and the
    // current approved recipient. Take may transfer only the already-produced
    // value for that recipient; it must not run another read or authorize one.
    class SourcePublication final {
      public:
        using Check = bool (*)(const void *, const ProtectedLocalRecipientOwner &,
                               const TypedResultRecipient &) noexcept;
        using Take = bool (*)(const void *, const ProtectedLocalRecipientOwner &,
                              const TypedResultRecipient &, std::string &) noexcept;

        SourcePublication(std::shared_ptr<const void> retained, Check check, Take take)
            : retained_(std::move(retained)), check_(check), take_(take) {}

      private:
        friend class ProtectedLocalResultReceipt;
        const std::shared_ptr<const void> retained_;
        const Check check_;
        const Take take_;
        std::atomic_bool bound_{false};

        bool Current(const ProtectedLocalRecipientOwner &owner,
                     const TypedResultRecipient &recipient) const noexcept {
            return retained_ && check_ && check_(retained_.get(), owner, recipient);
        }
    };

    static std::unique_ptr<ProtectedLocalResultReceipt>
    Bind(ProtectedLocalRecipientOwner owner, const TypedResultRecipient &recipient,
         std::shared_ptr<SourcePublication> source) noexcept {
        if (!owner.Valid() || !recipient.Valid() || !source || !source->take_ ||
            !source->Current(owner, recipient) ||
            source->bound_.exchange(true, std::memory_order_acq_rel))
            return {};
        try {
            auto result = std::unique_ptr<ProtectedLocalResultReceipt>(
                new ProtectedLocalResultReceipt(std::move(owner), recipient, std::move(source)));
            return result->Current() ? std::move(result) : nullptr;
        } catch (...) {
            return {};
        }
    }

    bool Current() const noexcept {
        return !revoked_.load(std::memory_order_acquire) && source_->Current(owner_, Recipient()) &&
               !revoked_.load(std::memory_order_acquire);
    }

    void Revoke() noexcept { revoked_.store(true, std::memory_order_release); }

    bool Take(const ProtectedLocalRecipientOwner &owner, const TypedResultRecipient &recipient,
              std::string &out) noexcept {
        out.clear();
        if (!owner_.Matches(owner) || !Recipient().Matches(recipient) || !Current() ||
            spent_.exchange(true, std::memory_order_acq_rel))
            return false;
        if (!source_->take_(source_->retained_.get(), owner_, Recipient(), out) || out.empty() ||
            out.size() > 65536 || out.front() != '{' || !Current()) {
            out.clear();
            return false;
        }
        return true;
    }

  private:
    ProtectedLocalResultReceipt(ProtectedLocalRecipientOwner owner,
                                const TypedResultRecipient &recipient,
                                std::shared_ptr<SourcePublication> source)
        : owner_(std::move(owner)), source_(std::move(source)), receiver_(recipient.receiver),
          generation_(recipient.generation), call_(recipient.call), tool_(recipient.tool),
          arguments_(recipient.arguments) {}

    TypedResultRecipient Recipient() const noexcept {
        return {receiver_, generation_, call_, tool_, arguments_};
    }

    const ProtectedLocalRecipientOwner owner_;
    const std::shared_ptr<const SourcePublication> source_;
    const void *const receiver_;
    const uint64_t generation_;
    const uint64_t call_;
    const std::string tool_;
    const std::string arguments_;
    std::atomic_bool revoked_{false};
    std::atomic_bool spent_{false};
};

} // namespace orot::litert
