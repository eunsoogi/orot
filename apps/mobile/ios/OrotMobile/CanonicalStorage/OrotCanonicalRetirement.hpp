#pragma once

#include <algorithm>
#include <functional>
#include <memory>
#include <mutex>
#include <utility>
#include <vector>

namespace orot {

// Registration and retirement share one lock. The returned subscription is
// only an observation of this owner, never permission to read the database.
class OrotCanonicalRetirement final {
  public:
    using Subscription = std::function<void()>;

    bool isLive() const {
        std::lock_guard lock(mutex_);
        return live_;
    }

    std::shared_ptr<const Subscription> subscribe(Subscription enqueue) {
        std::lock_guard lock(mutex_);
        if (!live_ || !enqueue)
            return {};
        observers_.erase(std::remove_if(observers_.begin(), observers_.end(),
                                        [](const auto &entry) { return entry.expired(); }),
                         observers_.end());
        auto subscription = std::make_shared<const Subscription>(std::move(enqueue));
        observers_.push_back(subscription);
        return subscription;
    }

    void retire() noexcept {
        decltype(observers_) observers;
        {
            std::lock_guard lock(mutex_);
            if (!live_)
                return;
            live_ = false;
            observers.swap(observers_);
        }
        for (const auto &entry : observers) {
            if (auto enqueue = entry.lock()) {
                try {
                    (*enqueue)();
                } catch (...) {
                    // The owner is already retired. Notification cannot block close.
                }
            }
        }
    }

  private:
    mutable std::mutex mutex_;
    bool live_ = true;
    std::vector<std::weak_ptr<const Subscription>> observers_;
};

} // namespace orot
