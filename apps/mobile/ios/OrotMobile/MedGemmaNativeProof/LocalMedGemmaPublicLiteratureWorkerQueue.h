#pragma once

#include <chrono>
#include <condition_variable>
#include <cstdint>
#include <mutex>
#include <optional>
#include <utility>

namespace orot::litert {

// One registered native call, one opaque completion, one physical owner thread.
// Neither correlation number grants permission; Completion is still checked by
// the existing replay ledger against its retained receiver and live grant.
template <class Completion> class PublicLiteratureWorkerQueue final {
  public:
    bool Await(uint64_t generation, uint64_t call) {
        std::lock_guard lock(mutex_);
        if (stopped_ || offered_ || !generation || !call)
            return false;
        offered_ = true;
        generation_ = generation;
        call_ = call;
        return true;
    }

    bool Submit(uint64_t generation, uint64_t call, Completion completion) {
        if (!completion.Current())
            return false;
        std::lock_guard lock(mutex_);
        if (stopped_ || !offered_ || submitted_ || generation != generation_ || call != call_)
            return false;
        submitted_ = true;
        completion_.emplace(std::move(completion));
        wake_.notify_one();
        return true;
    }

    template <class Current>
    std::optional<Completion> Take(std::chrono::steady_clock::time_point deadline,
                                   Current current) {
        std::unique_lock lock(mutex_);
        if (!offered_ || taking_)
            return {};
        taking_ = true;
        for (;;) {
            lock.unlock();
            const bool live = current();
            lock.lock();
            if (stopped_ || !live || std::chrono::steady_clock::now() >= deadline)
                return {};
            if (completion_) {
                auto result = std::exchange(completion_, std::nullopt);
                lock.unlock();
                return result->Current() ? std::move(result) : std::nullopt;
            }
            wake_.wait_for(lock, std::chrono::milliseconds(25));
        }
    }

    void Stop() {
        std::optional<Completion> discarded;
        {
            std::lock_guard lock(mutex_);
            stopped_ = true;
            discarded = std::exchange(completion_, std::nullopt);
            wake_.notify_one();
        }
        // Release callbacks outside the lock.
    }

    bool Stopped() {
        std::lock_guard lock(mutex_);
        return stopped_;
    }

  private:
    std::mutex mutex_;
    std::condition_variable wake_;
    std::optional<Completion> completion_;
    uint64_t generation_ = 0;
    uint64_t call_ = 0;
    bool offered_ = false;
    bool submitted_ = false;
    bool taking_ = false;
    bool stopped_ = false;
};
} // namespace orot::litert
