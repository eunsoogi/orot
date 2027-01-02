#pragma once

#include "OrotAsyncTransactionSlot.hpp"
#include <SQLCipher/sqlite3.h>

namespace orot {

// Native worker adapter for a single, already-open local SQLite connection.
// The owner must route ALL physical access through this slot or its unscoped
// reservation, drain active calls before close, and install no other authorizer.
// No lock is kept while JavaScript owns an open logical transaction.
class WorkerTransaction final {
  public:
    using Lease = AsyncTransactionSlot::Lease;
    using Intent = AsyncTransactionSlot::Intent;
    enum class Settlement { None, Committed, RolledBack };
    struct Result {
        Settlement settlement;
        int controlCode;
    };

    explicit WorkerTransaction(sqlite3 *handle) : handle_(handle) {}

    Lease reserveBegin() { return slot_.reserveBegin(); }
    bool enterUnscoped() { return slot_.enterUnscoped(); }
    void leaveUnscoped() { slot_.leaveUnscoped(); }
    void retireBeforeClose() { slot_.retire(); }

    bool beginOnWorker(const Lease &lease) {
        // Reserve exactly once at submission; confirm the same reservation on the
        // worker before any SQLite dispatch, not only on result delivery.
        std::lock_guard access(access_);
        if (!slot_.startBegin(lease))
            return false;
        controlDenied_ = false;
        const bool wasIdle = sqlite3_get_autocommit(handle_) != 0;
        const auto code = wasIdle ? control("BEGIN TRANSACTION") : SQLITE_MISUSE;
        const bool isIdle = sqlite3_get_autocommit(handle_) != 0;
        return slot_.completeBegin(lease, code == SQLITE_OK && !isIdle,
                                   wasIdle && (code == SQLITE_OK || isIdle));
    }

    auto submit(const Lease &lease) { return slot_.submit(lease); }

    // Adapter supplies existing OPBridge prepare/bind/step/finalize (not the
    // statement cache). No native result or SQL is serialized into the receipt.
    template <class Execute>
    bool executeOnWorker(const Lease &lease, std::uint64_t sequence, Execute execute) {
        std::lock_guard access(access_);
        if (!slot_.startJob(lease, sequence))
            return false;
        if (sqlite3_set_authorizer(handle_, authorize, this) != SQLITE_OK) {
            slot_.completeJob(lease, sequence, false);
            return false;
        }
        try {
            execute();
        } catch (...) {
            finishJob(lease, sequence);
            throw;
        }
        return finishJob(lease, sequence);
    }

    bool seal(const Lease &lease, Intent intent, bool synchronous = false) {
        return slot_.seal(lease, intent, synchronous);
    }

    Result settleOnWorker(const Lease &lease) {
        std::lock_guard access(access_);
        const auto intent = slot_.startTerminal(lease);
        if (!intent)
            return {Settlement::None, SQLITE_MISUSE};
        Result result{Settlement::None, SQLITE_MISUSE};
        if (!sqlite3_get_autocommit(handle_)) {
            if (*intent == Intent::Commit && !controlDenied_) {
                result.controlCode = control("COMMIT");
                if (result.controlCode == SQLITE_OK && sqlite3_get_autocommit(handle_))
                    result.settlement = Settlement::Committed;
                else if (result.controlCode != SQLITE_OK && !sqlite3_get_autocommit(handle_) &&
                         control("ROLLBACK") == SQLITE_OK && sqlite3_get_autocommit(handle_))
                    result.settlement = Settlement::RolledBack;
            } else {
                result.controlCode = control("ROLLBACK");
                if (result.controlCode == SQLITE_OK && sqlite3_get_autocommit(handle_)) {
                    result.settlement = Settlement::RolledBack;
                    if (controlDenied_)
                        result.controlCode = SQLITE_AUTH;
                }
            }
        }
        if (!slot_.completeTerminal(lease, result.settlement != Settlement::None))
            result.settlement = Settlement::None;
        return result;
    }

  private:
    static bool pragmaIs(const char *name, const char *expected) noexcept {
        return name && sqlite3_stricmp(name, expected) == 0;
    }

    static bool scopedPragma(const char *name, const char *argument,
                             const char *database) noexcept {
        // FTS5 reads the TEMP data version while stepping queries and dropping
        // memory-only indexes. This argument-free read does not change connection policy.
        if (pragmaIs(database, "temp"))
            return !argument && pragmaIs(name, "data_version");
        // SQLite reports normalized PRAGMA names and separates the optional
        // argument. Migration introspection and the user-version header update
        // are permitted; connection policy and other headers remain forbidden.
        if (database && !pragmaIs(database, "main"))
            return false;
        if (pragmaIs(name, "table_info") || pragmaIs(name, "index_info"))
            return argument && *argument;
        // The checkpoint schema proof reads foreign keys on the same transaction.
        // This read needs a named table in the explicitly selected main schema.
        if (pragmaIs(name, "foreign_key_list"))
            return pragmaIs(database, "main") && argument && *argument;
        // A constrained ALTER delegates validation to an internal quick_check
        // PRAGMA. It reads integrity state whether parameterized or not.
        if (pragmaIs(name, "quick_check"))
            return true;
        if (pragmaIs(name, "user_version"))
            return true;
        return !argument && (pragmaIs(name, "data_version") || pragmaIs(name, "schema_version") ||
                             pragmaIs(name, "compile_options") || pragmaIs(name, "cipher_version"));
    }

    static int authorize(void *context, int action, const char *name, const char *argument,
                         const char *database, const char *) noexcept {
        if (action == SQLITE_TRANSACTION || action == SQLITE_SAVEPOINT || action == SQLITE_ATTACH ||
            action == SQLITE_DETACH ||
            (action == SQLITE_PRAGMA && !scopedPragma(name, argument, database))) {
            static_cast<WorkerTransaction *>(context)->controlDenied_ = true;
            return SQLITE_DENY;
        }
        return SQLITE_OK;
    }

    bool finishJob(const Lease &lease, std::uint64_t sequence) {
        const auto clear = sqlite3_set_authorizer(handle_, nullptr, nullptr);
        return slot_.completeJob(lease, sequence,
                                 clear == SQLITE_OK && !sqlite3_get_autocommit(handle_));
    }

    int control(const char *sql) { return sqlite3_exec(handle_, sql, nullptr, nullptr, nullptr); }

    sqlite3 *const handle_;
    AsyncTransactionSlot slot_;
    std::mutex access_;
    bool controlDenied_ = false;
};

} // namespace orot
