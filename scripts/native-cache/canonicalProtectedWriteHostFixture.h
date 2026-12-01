#pragma once
#include <cstring>
#include <thread>

inline bool injectOwnedRollbackFailure = false;

extern "C" int OrotCanonicalTestExec(sqlite3 *db, const char *sql,
                                     int (*callback)(void *, int, char **, char **), void *context,
                                     char **message) {
    if (injectOwnedRollbackFailure && std::strcmp(sql, "ROLLBACK") == 0) {
        injectOwnedRollbackFailure = false;
        return SQLITE_IOERR;
    }
    return sqlite3_exec(db, sql, callback, context, message);
}

namespace canonical_write_fixture {
using Owner = opsqlite::CanonicalLocalOwnership;
using Commit = std::function<bool()>;
using Result = opsqlite::ProtectedWriteResult;

template <typename Write, typename Current>
bool committed(const Owner &owner, Write write, Current current) {
    return owner.withProtectedWriteTransaction(write, current) == Result::committed;
}

template <typename Write, typename Current>
bool denied(const Owner &owner, Write write, Current current) {
    return owner.withProtectedWriteTransaction(write, current) == Result::denied;
}

inline bool execute(sqlite3 *db, const char *sql) {
    return sqlite3_exec(db, sql, nullptr, nullptr, nullptr) == SQLITE_OK;
}

inline int count(const Owner &owner) {
    int result = -1;
    assert(owner.withProtectedReadFence([&](sqlite3 *db) {
        sqlite3_stmt *statement = nullptr;
        assert(sqlite3_prepare_v2(db, "SELECT COUNT(*) FROM write_fixture", -1, &statement,
                                  nullptr) == SQLITE_OK);
        assert(sqlite3_step(statement) == SQLITE_ROW);
        result = sqlite3_column_int(statement, 0);
        return sqlite3_finalize(statement) == SQLITE_OK;
    }));
    return result;
}

inline bool allowed(const Commit &commit) { return commit(); }

inline void prepare(const Owner &owner) {
    assert(committed(
        owner,
        [](sqlite3 *db) {
            return execute(db, "CREATE TABLE write_fixture (ordinal INTEGER PRIMARY KEY)");
        },
        allowed));
}

inline void verifyCommitAndRollback(const Owner &owner) {
    prepare(owner);
    Commit escaped;
    assert(committed(
        owner, [](sqlite3 *db) { return execute(db, "INSERT INTO write_fixture VALUES (1), (2)"); },
        [&](const Commit &commit) -> bool {
            escaped = commit;
            std::thread wrongThread([&] { assert(!commit()); });
            wrongThread.join();
            assert(commit() && !commit());
            throw std::runtime_error("After durable commit");
        }));
    assert(!escaped() && count(owner) == 2);
    const auto insert = [](sqlite3 *db) {
        return execute(db, "INSERT INTO write_fixture VALUES (3)");
    };
    assert(denied(owner, insert, [&](const Commit &commit) {
        escaped = commit;
        return true; // Caller approval cannot replace executing COMMIT.
    }));
    assert(!escaped() && count(owner) == 2);
    assert(denied(
        owner,
        [&](sqlite3 *db) {
            assert(insert(db));
            return false;
        },
        allowed));
    assert(denied(
        owner,
        [&](sqlite3 *db) -> bool {
            assert(insert(db));
            throw std::runtime_error("Before finalization");
        },
        allowed));
    assert(count(owner) == 2);
    assert(denied(
        owner, [](sqlite3 *db) { return execute(db, "INSERT INTO write_fixture VALUES (3)"); },
        [](const Commit &commit) {
            std::thread lockAndUnlock([] {
                OrotSetCanonicalStartupProtected(false);
                OrotSetCanonicalStartupProtected(true);
            });
            lockAndUnlock.join();
            return commit();
        }));
    assert(count(owner) == 2);
    assert(denied(
        owner,
        [&](sqlite3 *db) {
            assert(insert(db));
            assert(sqlite3_exec(db, "COMMIT", nullptr, nullptr, nullptr) == SQLITE_AUTH);
            assert(sqlite3_exec(db, "SAVEPOINT other_work", nullptr, nullptr, nullptr) ==
                   SQLITE_AUTH);
            return true; // Ignoring an authorization failure cannot commit earlier writes.
        },
        allowed));
    assert(count(owner) == 2);
    OrotSetCanonicalStartupProtected(false);
    assert(denied(
        owner,
        [](sqlite3 *) {
            assert(false && "A locked owner must reject before the writer runs");
            return true;
        },
        allowed));
    OrotSetCanonicalStartupProtected(true);
}

template <typename Executor>
void verifyStableAndQuarantined(facebook::jsi::Runtime &runtime, const Owner &owner,
                                Executor &executor) {
    verifyCommitAndRollback(owner);
    const auto evaluate = [&](const char *body) {
        runtime.evaluateJavaScript(std::make_shared<facebook::jsi::StringBuffer>(body),
                                   "canonical-write-quarantine");
    };
    sqlite3 *pending = nullptr;
    assert(owner.withProtectedWriteTransaction(
               [&](sqlite3 *db) {
                   assert(execute(db, "INSERT INTO write_fixture VALUES (3)"));
                   pending = db; // Observe the poisoned handle only before draining its close.
                   injectOwnedRollbackFailure = true;
                   return false;
               },
               allowed) == Result::uncertain);
    assert(!injectOwnedRollbackFailure && !owner.isOpen() && !sqlite3_get_autocommit(pending));
    assert(denied(
        owner,
        [](sqlite3 *) {
            assert(false && "A quarantined owner cannot run another writer");
            return true;
        },
        allowed));
    sqlite3_stmt *blocked = nullptr;
    assert(sqlite3_prepare_v2(pending, "SELECT * FROM write_fixture", -1, &blocked, nullptr) ==
           SQLITE_AUTH);
    assert(!blocked);
    evaluate(R"JS(
        var ordinaryDenied = false, successorDenied = false;
        try { startup.raw.executeSync('SELECT * FROM write_fixture'); } catch (error) {
          ordinaryDenied = /database is closed/.test(error.message);
        }
        try {
          __OPSQLiteProxy.open({name:'orot-secure.db', encryptionKey:'a'.repeat(64), failOnCreate:true});
        } catch (error) {
          successorDenied = /closure is unconfirmed/.test(error.message);
        }
        var unreleased = startup.releaseAfterClose() === false;
    )JS");
    for (auto claim : {"ordinaryDenied", "successorDenied", "unreleased"})
        assert(runtime.global().getProperty(runtime, claim).getBool());
    executor.drain(runtime);
    evaluate(R"JS(
        var released = startup.releaseAfterClose();
        var reopened = __OPSQLiteProxy.open({name:'orot-secure.db', encryptionKey:'a'.repeat(64), failOnCreate:true});
        var deniedRows = reopened.executeSync('SELECT COUNT(*) AS n FROM write_fixture WHERE ordinal=3').rows[0].n;
        reopened.close();
    )JS");
    assert(runtime.global().getProperty(runtime, "released").getBool());
    assert(runtime.global().getProperty(runtime, "deniedRows").getNumber() == 0);
    std::cout << "PASS: failed ROLLBACK quarantines ordinary access until exact physical closure\n";
}

inline void
verifyRetirementAndReopen(facebook::jsi::Runtime &runtime, const Owner &owner,
                          const std::shared_ptr<opsqlite::OrotLocalRuntimeHolder> &holder,
                          const std::filesystem::path &folder) {
    const auto evaluate = [&](const char *body) {
        runtime.evaluateJavaScript(std::make_shared<facebook::jsi::StringBuffer>(body),
                                   "canonical-protected-write");
    };
    evaluate(R"JS(
        var foreign = __OPSQLiteProxy.open({name:'foreign.db', encryptionKey:'a'.repeat(64)});
    )JS");
    assert(!owner.belongsToFacadeOnExecutor(
        runtime, runtime.global().getPropertyAsObject(runtime, "foreign")));
    evaluate("foreign.close();");
    prepare(owner);
    assert(denied(
        owner, [](sqlite3 *db) { return execute(db, "INSERT INTO write_fixture VALUES (1), (2)"); },
        [&](const Commit &commit) {
            std::thread retiring([&] { holder->retire(); });
            retiring.join();
            return commit();
        }));
    assert(!owner.isOpen());
    // Reopen only after the exact original physically closes, using the same
    // synthetic key to query durable state independently.
    evaluate("startup.raw.close();");
    sqlite3 *independent = nullptr;
    const std::string key(64, 'a');
    assert(sqlite3_open_v2((folder / "orot-secure.db").c_str(), &independent, SQLITE_OPEN_READONLY,
                           nullptr) == SQLITE_OK);
    assert(sqlite3_key(independent, key.data(), key.size()) == SQLITE_OK);
    sqlite3_stmt *statement = nullptr;
    assert(sqlite3_prepare_v2(independent, "SELECT COUNT(*) FROM write_fixture", -1, &statement,
                              nullptr) == SQLITE_OK);
    assert(sqlite3_step(statement) == SQLITE_ROW && sqlite3_column_int(statement, 0) == 0);
    assert(sqlite3_finalize(statement) == SQLITE_OK && sqlite3_close(independent) == SQLITE_OK);
    std::cout
        << "PASS: exact write owner, one-use commit, rollback, late lock and runtime retirement\n";
}
} // namespace canonical_write_fixture
