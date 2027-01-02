#pragma once

#include "SqliteQuery.hpp"
#include <atomic>
#include <cstdint>
#include <stdexcept>

namespace orot {

/** Interrupts for a connection whose async statements run on one worker
 * thread. sqlite3_interrupt() stops only a statement that is already running:
 * one that starts later clears it. Each async statement records the interrupt
 * generation when it is handed to the worker; an interrupt after that stops it
 * whether it is running or has not started yet. A statement handed over after
 * the interrupt runs normally (#4065). */
class StatementInterrupt {
  public:
    using Generation = std::uint64_t;

    /** On the calling thread, when a statement is handed to the worker. */
    Generation handOver() const noexcept { return generation_.load(std::memory_order_acquire); }

    /** Stops every statement handed over before this call. */
    void interrupt(sqlite3 *db) noexcept {
        generation_.fetch_add(1, std::memory_order_acq_rel);
        if (db != nullptr)
            sqlite3_interrupt(db);
    }

    /** On the worker: runs `statement` unless an interrupt came after
     * `handedOver`, and stops it as soon as one comes. */
    template <typename Statement>
    auto run(sqlite3 *db, Generation handedOver, Statement &&statement) {
        if (stale(handedOver))
            throw storage::SqliteError(SQLITE_INTERRUPT);
        const Watch watch(*this, db, handedOver);
        return statement();
    }

  private:
    class Watch {
      public:
        Watch(StatementInterrupt &owner, sqlite3 *db, Generation handedOver) : db_(db) {
            owner.current_.store(handedOver, std::memory_order_release);
            sqlite3_progress_handler(db_, kInstructionsPerCheck, &check, &owner);
        }
        ~Watch() { sqlite3_progress_handler(db_, 0, nullptr, nullptr); }
        Watch(const Watch &) = delete;
        Watch &operator=(const Watch &) = delete;

      private:
        sqlite3 *db_;
    };

    static int check(void *context) noexcept {
        const auto &owner = *static_cast<const StatementInterrupt *>(context);
        return owner.stale(owner.current_.load(std::memory_order_acquire)) ? 1 : 0;
    }

    bool stale(Generation handedOver) const noexcept {
        return generation_.load(std::memory_order_acquire) != handedOver;
    }

    static constexpr int kInstructionsPerCheck = 100;
    std::atomic<Generation> generation_{0};
    std::atomic<Generation> current_{0};
};

} // namespace orot
