#pragma once

#include "../../node_modules/@op-engineering/op-sqlite/cpp/OrotCanonicalRetirement.hpp"
#include <atomic>
#include <cstdint>
#include <memory>
#include <mutex>
#include <utility>

namespace orot::apple_transcript {
// The epoch remains the positive check even if JavaScript misses the event.
// A separate observer ledger is only for promptly retiring the original operation.
class ProtectionEpoch final {
  public:
    uint64_t load() const { return epoch_.load(); }

    void set(bool available) {
        std::shared_ptr<opsqlite::OrotCanonicalRetirement> retired;
        {
            std::lock_guard lock(mutex_);
            const auto word = epoch_.load();
            if (static_cast<bool>(word & 1) == available)
                return;
            if (available) {
                try {
                    observers_ = std::make_shared<opsqlite::OrotCanonicalRetirement>();
                } catch (...) {
                    return; // Without an observer ledger, admission remains unavailable.
                }
            } else {
                retired = std::move(observers_);
            }
            epoch_.store(word + 1);
        }
        if (retired)
            retired->retire();
    }

    std::shared_ptr<const opsqlite::OrotCanonicalRetirement::Subscription>
    observe(uint64_t epoch, opsqlite::OrotCanonicalRetirement::Subscription enqueue) {
        std::lock_guard lock(mutex_);
        if (!observers_ || epoch_.load() != epoch)
            return {};
        return observers_->subscribe(std::move(enqueue));
    }

  private:
    std::atomic<uint64_t> epoch_{0};
    std::mutex mutex_;
    std::shared_ptr<opsqlite::OrotCanonicalRetirement> observers_;
};
} // namespace orot::apple_transcript
