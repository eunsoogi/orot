#pragma once

#include "OrotCanonicalRetirement.hpp"
#include "EncryptedBackup.hpp"
#include "OrotPhysicalClose.hpp"
#include "OrotStatementInterrupt.hpp"
#include "OrotWorkerTransaction.hpp"
#include "SqliteQuery.hpp"
#include <memory>
#include <mutex>
#include <optional>

namespace orot::storage {

// One app-owned connection, with the existing Orot admission, transaction
// settlement, retirement and interruption contracts. The native executor
// invokes worker methods serially; JSI never receives a raw SQLite pointer.
// The registry retains a retired connection until confirmed physical close.
class CanonicalConnectionOwner final {
  public:
    using Gate = orot::WorkerTransaction;
    using Lease = Gate::Lease;
    using Intent = Gate::Intent;
    using Generation = orot::StatementInterrupt::Generation;

    explicit CanonicalConnectionOwner(sqlite3 *db)
        : handle_(db), transactions_(db),
          retirement_(std::make_shared<orot::OrotCanonicalRetirement>()) {}
    CanonicalConnectionOwner(const CanonicalConnectionOwner &) = delete;
    CanonicalConnectionOwner &operator=(const CanonicalConnectionOwner &) = delete;

    bool live() const { return retirement_->isLive(); }
    auto retirement() const { return retirement_; }

    // Reserve before dispatch. The unique ticket owns exactly one existing
    // unscoped reservation, and its destruction releases that reservation even
    // when the queued runtime drops work before calling the worker. The native
    // registry retains this owner until its scheduled tickets have drained.
    class UnscopedReservation final {
        friend class CanonicalConnectionOwner;
        CanonicalConnectionOwner &owner_;
        Generation generation_;
        UnscopedReservation(CanonicalConnectionOwner &owner, Generation generation)
            : owner_(owner), generation_(generation) {}

      public:
        UnscopedReservation(const UnscopedReservation &) = delete;
        UnscopedReservation &operator=(const UnscopedReservation &) = delete;
        ~UnscopedReservation() { owner_.transactions_.leaveUnscoped(); }
    };
    using UnscopedTicket = std::unique_ptr<UnscopedReservation>;

    UnscopedTicket reserveUnscoped() {
        if (!live() || !transactions_.enterUnscoped())
            return {};
        try {
            return UnscopedTicket(new UnscopedReservation(*this, interrupt_.handOver()));
        } catch (...) {
            transactions_.leaveUnscoped();
            throw;
        }
    }

    QueryResult executeUnscoped(UnscopedTicket ticket, const std::string &sql,
                                const std::vector<Value> &bindings = {}) {
        if (!ticket || &ticket->owner_ != this)
            throw SqliteError(SQLITE_MISUSE);
        std::lock_guard worker(workerAccess_);
        requireWorkerOwner();
        return interrupt_.run(handle_, ticket->generation_,
                              [&] { return execute(handle_, sql, bindings); });
    }

    void copyOnWorker(UnscopedTicket ticket, const std::string &destination, std::string_view key) {
        if (!ticket || &ticket->owner_ != this)
            throw SqliteError(SQLITE_MISUSE);
        std::lock_guard worker(workerAccess_);
        requireWorkerOwner();
        auto result = interrupt_.run(handle_, ticket->generation_, [&] {
            return copyEncryptedDatabase(handle_, destination, key);
        });
        if (result.unclosedDestination) {
            // The exact destination stays with the same owner until strict
            // close. An unconfirmed backup may never authorize placement.
            backupDestinations_.push_back(result.unclosedDestination);
        }
        checkSqlite(result.status);
    }

    Lease reserveTransaction() { return live() ? transactions_.reserveBegin() : Lease{}; }

    bool begin(const Lease &lease) {
        std::lock_guard worker(workerAccess_);
        return live() && transactions_.beginOnWorker(lease);
    }

    struct TransactionQuery {
        std::uint64_t sequence;
        Generation generation;
    };
    std::optional<TransactionQuery> reserveQuery(const Lease &lease) {
        if (!live())
            return {};
        const auto sequence = transactions_.submit(lease);
        return sequence ? std::optional<TransactionQuery>{{*sequence, interrupt_.handOver()}}
                        : std::nullopt;
    }

    QueryResult executeTransaction(const Lease &lease, TransactionQuery query,
                                   const std::string &sql,
                                   const std::vector<Value> &bindings = {}) {
        std::lock_guard worker(workerAccess_);
        requireWorkerOwner();
        QueryResult result;
        if (!transactions_.executeOnWorker(lease, query.sequence, [&] {
                result = interrupt_.run(handle_, query.generation,
                                        [&] { return execute(handle_, sql, bindings); });
            }))
            throw SqliteError(SQLITE_MISUSE);
        return result;
    }

    bool seal(const Lease &lease, Intent intent, bool synchronous = false) {
        return live() && transactions_.seal(lease, intent, synchronous);
    }

    Gate::Result settle(const Lease &lease) {
        std::lock_guard worker(workerAccess_);
        if (!live())
            return {Gate::Settlement::None, SQLITE_MISUSE};
        return transactions_.settleOnWorker(lease);
    }

    // Native-only protected reads use the same unscoped admission and serial
    // physical access as JS. The existing publication owner supplies its
    // exact protected-generation witness; the callback cannot outlive it.
    bool withProtectedReadFence(const std::function<bool()> &current,
                                const std::function<bool(sqlite3 *)> &read) {
        auto ticket = reserveUnscoped();
        if (!ticket)
            return false;
        std::unique_lock worker(workerAccess_, std::try_to_lock);
        if (!worker.owns_lock() || !live() || !handle_ || !current() ||
            !sqlite3_get_autocommit(handle_) ||
            sqlite3_exec(handle_, "BEGIN IMMEDIATE", nullptr, nullptr, nullptr) != SQLITE_OK)
            return false;
        // Preserve the original native read fence's cross-connection write
        // exclusion while the bounded application callback claims its result.
        struct EndRead {
            sqlite3 *db;
            ~EndRead() { sqlite3_exec(db, "ROLLBACK", nullptr, nullptr, nullptr); }
        } end{handle_};
        return live() && current() && read(handle_) && current() && live();
    }

    // Native publication verifier owns the original connection and runs its
    // existing schema transaction. Unlike protected consumer reads, this
    // verifier already manages its own BEGIN/ROLLBACK.
    bool verifyOnExecutor(const std::function<bool()> &current,
                          const std::function<bool(sqlite3 *)> &verify) {
        auto ticket = reserveUnscoped();
        if (!ticket)
            return false;
        std::lock_guard worker(workerAccess_);
        return live() && handle_ && current() && sqlite3_get_autocommit(handle_) &&
               verify(handle_) && sqlite3_get_autocommit(handle_) && current() && live();
    }

    // The handle lock protects only interruption versus physical close. It is
    // not held by executing SQL, so the native interrupt can stop a live query.
    void interrupt() {
        std::lock_guard lock(handleMutex_);
        interrupt_.interrupt(handle_);
    }

    void retire() {
        retirement_->retire();
        transactions_.retireBeforeClose();
        interrupt();
    }

    // Called by the serial executor after retiring/draining scheduled jobs.
    // SQLITE_BUSY leaves the exact pointer owned here and never sends success.
    int closeOnWorker() {
        if (live())
            return SQLITE_MISUSE;
        std::lock_guard worker(workerAccess_);
        std::lock_guard lock(handleMutex_);
        for (auto &destination : backupDestinations_) {
            if (destination) {
                const auto closed = orot::closePhysical(destination);
                if (closed != SQLITE_OK)
                    return closed;
            }
        }
        // The same retained owner may have already confirmed closure in
        // its queued retirement. Never close or substitute another handle.
        return handle_ ? orot::closePhysical(handle_) : SQLITE_OK;
    }

    bool physicallyClosed() const {
        std::lock_guard lock(handleMutex_);
        return handle_ == nullptr;
    }

  private:
    void requireWorkerOwner() const {
        if (!live() || !handle_)
            throw SqliteError(SQLITE_INTERRUPT);
    }

    sqlite3 *handle_;
    std::vector<sqlite3 *> backupDestinations_;
    Gate transactions_;
    orot::StatementInterrupt interrupt_;
    std::shared_ptr<orot::OrotCanonicalRetirement> retirement_;
    std::mutex workerAccess_;
    mutable std::mutex handleMutex_;
};

} // namespace orot::storage
