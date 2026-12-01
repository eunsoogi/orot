#pragma once

#include <sqlite3.h>

#include <functional>
#include <memory>
#include <thread>

namespace orot::photo {

// Mint a distinct native identity for each canonical connection/protection
// epoch. Equal-looking route or reply metadata cannot reuse this identity.
struct PrimaryEpoch final {};
using Primary = std::shared_ptr<const PrimaryEpoch>;

enum class TransactionResult { denied, committed, uncertain };

using Current = std::function<bool()>;
using Write = std::function<bool(sqlite3 *)>;
using UseLockedHandle = std::function<void(sqlite3 *, const Primary &)>;
using WithLockedHandle = std::function<void(const UseLockedHandle &)>;
using Finalize = std::function<bool()>;
using WhileCommitCurrent = std::function<void(const Finalize &)>;
using Quarantine = std::function<void()>;

namespace detail {

inline bool execute(sqlite3 *connection, const char *sql) {
    return sqlite3_exec(connection, sql, nullptr, nullptr, nullptr) == SQLITE_OK;
}

inline bool samePrimary(const Primary &expected, const Primary &observed) {
    return expected && observed && expected.get() == observed.get() &&
           !expected.owner_before(observed) && !observed.owner_before(expected);
}

struct FinalizerState {
    const std::thread::id thread = std::this_thread::get_id();
    bool used = false;
    bool committed = false;
    bool ambiguous = false;
};

inline TransactionResult onLockedHandle(sqlite3 *connection, const Current &current,
                                        const Write &write,
                                        const WhileCommitCurrent &whileCommitCurrent) {
    if (!connection || !sqlite3_get_autocommit(connection))
        return TransactionResult::denied;
    auto state = std::make_shared<FinalizerState>();
    if (!current())
        return TransactionResult::denied;
    if (!execute(connection, "BEGIN IMMEDIATE"))
        return sqlite3_get_autocommit(connection) ? TransactionResult::denied
                                                  : TransactionResult::uncertain;

    try {
        if (current() && write(connection) && current() && !sqlite3_get_autocommit(connection)) {
            std::weak_ptr<FinalizerState> scoped = state;
            // The native caller linearizes canonical and photo retirement with
            // this finalizer, while the original handle lock remains held.
            whileCommitCurrent([scoped, connection, &current] {
                const auto live = scoped.lock();
                if (!live || live->thread != std::this_thread::get_id() || live->used)
                    return false;
                live->used = true;
                if (!current() || sqlite3_get_autocommit(connection))
                    return false;
                live->committed =
                    execute(connection, "COMMIT") && sqlite3_get_autocommit(connection);
                live->ambiguous = !live->committed && sqlite3_get_autocommit(connection);
                return live->committed;
            });
        }
    } catch (...) {
        // The callback cannot undo an already completed SQLite commit.
    }
    const auto finished = *state;
    state.reset();
    if (finished.committed)
        return TransactionResult::committed;
    // Unexpected autocommit or a failed rollback cannot authorize cleanup.
    if (finished.ambiguous || sqlite3_get_autocommit(connection))
        return TransactionResult::uncertain;
    return execute(connection, "ROLLBACK") && sqlite3_get_autocommit(connection)
               ? TransactionResult::denied
               : TransactionResult::uncertain;
}

} // namespace detail

/// Both native fences must be synchronous and bounded. The handle visitor
/// runs once on the caller thread while close and competing writers are
/// excluded. The handle owner also supplies nonblocking SQLite admission.
/// The writer uses statements only, retains no handle and may
/// neither reenter the owner nor issue transaction control. Failed adoption
/// never grants authority to unlink staged files. On uncertain settlement
/// the caller must synchronously retire the connection before releasing the
/// lock, deferring physical close until after unlocking.
inline TransactionResult withOwnedSentPhotoTransaction(const Primary &primary,
                                                       const WithLockedHandle &withLockedHandle,
                                                       const Current &current, const Write &write,
                                                       const WhileCommitCurrent &whileCommitCurrent,
                                                       const Quarantine &quarantine) {
    if (!primary || !withLockedHandle || !current || !write || !whileCommitCurrent || !quarantine)
        return TransactionResult::denied;
    auto result = TransactionResult::denied;
    bool visited = false;
    try {
        withLockedHandle([&](sqlite3 *connection, const Primary &observed) {
            if (visited)
                return;
            visited = true;
            if (!detail::samePrimary(primary, observed))
                return;
            result = detail::onLockedHandle(connection, current, write, whileCommitCurrent);
            if (result == TransactionResult::uncertain)
                quarantine();
        });
    } catch (...) {
        // A lock wrapper failure after commit does not roll that commit back.
    }
    return result;
}

} // namespace orot::photo
