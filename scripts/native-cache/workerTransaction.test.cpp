#include <sqlite3.h>
#include "OrotWorkerTransaction.hpp"
#include "OPBridge.hpp"
#include <cassert>
#include <cstdio>
#include <cstdlib>
#include <unistd.h>

using Gate = orot::WorkerTransaction;
#include <thread>

static void execute(sqlite3 *db, const char *sql) {
    assert(sqlite3_exec(db, sql, nullptr, nullptr, nullptr) == SQLITE_OK);
}

static int count(sqlite3 *db) {
    sqlite3_stmt *stmt = nullptr;
    assert(sqlite3_prepare_v2(db, "SELECT count(*) FROM records", -1, &stmt, nullptr) == SQLITE_OK);
    assert(sqlite3_step(stmt) == SQLITE_ROW);
    const auto result = sqlite3_column_int(stmt, 0);
    assert(sqlite3_finalize(stmt) == SQLITE_OK);
    return result;
}

int main() {
    char path[] = "/tmp/native-transaction-settlement.XXXXXX";
    const int fd = mkstemp(path);
    assert(fd >= 0);
    close(fd);
    sqlite3 *writer = nullptr, *reader = nullptr;
    assert(sqlite3_open_v2(path, &writer, SQLITE_OPEN_READWRITE | SQLITE_OPEN_FULLMUTEX, nullptr) ==
           SQLITE_OK);
    assert(sqlite3_key(writer, "synthetic-only", 14) == SQLITE_OK);
    execute(writer, "CREATE TABLE records (value INTEGER UNIQUE)");
    assert(sqlite3_open_v2(path, &reader, SQLITE_OPEN_READONLY | SQLITE_OPEN_FULLMUTEX, nullptr) ==
           SQLITE_OK);
    assert(sqlite3_key(reader, "synthetic-only", 14) == SQLITE_OK);
    Gate gate(writer), other(reader);
    const auto lease = gate.reserveBegin();
    const auto wrong = other.reserveBegin();
    assert(!gate.beginOnWorker(wrong));
    assert(gate.beginOnWorker(lease));
    assert(!gate.beginOnWorker(lease));
    assert(!gate.enterUnscoped());
    const auto queued = gate.submit(lease);
    assert(queued && !gate.seal(lease, Gate::Intent::Commit, true));
    execute(reader, "BEGIN");
    assert(count(reader) == 0);
    assert(gate.seal(lease, Gate::Intent::Commit));
    assert(!gate.submit(lease));
    assert(gate.settleOnWorker(lease).settlement == Gate::Settlement::None);
    std::thread worker([&] {
        assert(gate.executeOnWorker(lease, *queued, [&] {
            (void)opsqlite::opsqlite_execute(writer, "INSERT INTO records VALUES (7)", nullptr);
        }));
        const auto result = gate.settleOnWorker(lease);
        assert(result.controlCode == SQLITE_BUSY);
        assert(result.settlement == Gate::Settlement::RolledBack);
    });
    worker.join();
    execute(reader, "ROLLBACK");
    assert(count(writer) == 0);
    const auto good = gate.reserveBegin();
    assert(gate.beginOnWorker(good));
    const auto put = gate.submit(good);
    assert(put && gate.executeOnWorker(good, *put, [&] {
        (void)opsqlite::opsqlite_execute(writer, "INSERT INTO records VALUES (7)", nullptr);
    }));
    assert(gate.seal(good, Gate::Intent::Commit, true));
    assert(gate.settleOnWorker(good).settlement == Gate::Settlement::Committed);
    assert(count(writer) == 1);
    const auto bad = gate.reserveBegin();
    assert(gate.beginOnWorker(bad));
    const auto raw = gate.submit(bad);
    assert(raw && gate.executeOnWorker(bad, *raw, [&] {
        assert(sqlite3_exec(writer, "DELETE FROM records; COMMIT; BEGIN;", nullptr, nullptr,
                            nullptr) == SQLITE_AUTH);
    }));
    assert(gate.seal(bad, Gate::Intent::Commit, true));
    const auto denied = gate.settleOnWorker(bad);
    assert(denied.settlement == Gate::Settlement::RolledBack);
    assert(denied.controlCode == SQLITE_AUTH);
    assert(count(writer) == 1);
    const auto migration = gate.reserveBegin();
    assert(gate.beginOnWorker(migration));
    const auto table = gate.submit(migration);
    const auto index = gate.submit(migration);
    const auto constraint = gate.submit(migration);
    const auto version = gate.submit(migration);
    assert(table && index && constraint && version);
    assert(gate.executeOnWorker(migration, *table, [&] {
        const auto info = opsqlite::opsqlite_execute(writer, "PRAGMA table_info(records)", nullptr);
        assert(info.rows.size() == 1);
    }));
    assert(gate.executeOnWorker(migration, *index, [&] {
        const auto info = opsqlite::opsqlite_execute(
            writer, "PRAGMA main.index_info(sqlite_autoindex_records_1)", nullptr);
        assert(info.rows.size() == 1);
    }));
    assert(gate.executeOnWorker(migration, *constraint, [&] {
        (void)opsqlite::opsqlite_execute(writer,
                                         "ALTER TABLE records ADD COLUMN constrained INTEGER "
                                         "CHECK (constrained IS NULL OR constrained >= 0)",
                                         nullptr);
        const auto integrity =
            opsqlite::opsqlite_execute(writer, "PRAGMA main.quick_check(records)", nullptr);
        assert(integrity.rows.size() == 1);
    }));
    assert(gate.executeOnWorker(migration, *version, [&] {
        execute(writer, "PRAGMA user_version = 20; PRAGMA schema_version;");
    }));
    assert(gate.seal(migration, Gate::Intent::Commit, true));
    assert(gate.settleOnWorker(migration).settlement == Gate::Settlement::Committed);
    const auto checkVersion = [&](int expected) {
        sqlite3_stmt *stmt = nullptr;
        assert(sqlite3_prepare_v2(writer, "PRAGMA user_version", -1, &stmt, nullptr) == SQLITE_OK);
        assert(sqlite3_step(stmt) == SQLITE_ROW && sqlite3_column_int(stmt, 0) == expected);
        assert(sqlite3_finalize(stmt) == SQLITE_OK);
    };
    checkVersion(20);
    for (const char *forbidden :
         {"PRAGMA schema_version=40", "PRAGMA temp_store=MEMORY", "PRAGMA writable_schema=ON",
          "PRAGMA journal_mode=WAL", "PRAGMA rekey='synthetic-not-used'"}) {
        const auto veto = gate.reserveBegin();
        assert(gate.beginOnWorker(veto));
        const auto sql = gate.submit(veto);
        assert(sql && gate.executeOnWorker(veto, *sql, [&] {
            execute(writer, "PRAGMA user_version=21");
            assert(sqlite3_exec(writer, forbidden, nullptr, nullptr, nullptr) == SQLITE_AUTH);
        }));
        assert(gate.seal(veto, Gate::Intent::Commit, true));
        const auto denied = gate.settleOnWorker(veto);
        assert(denied.settlement == Gate::Settlement::RolledBack &&
               denied.controlCode == SQLITE_AUTH);
        checkVersion(20);
    }
    const auto closing = gate.reserveBegin();
    gate.retireBeforeClose();
    assert(!gate.beginOnWorker(closing));
    assert(!gate.enterUnscoped());
    assert(sqlite3_close(reader) == SQLITE_OK);
    assert(sqlite3_close(writer) == SQLITE_OK);
    assert(!gate.beginOnWorker(closing));
    assert(gate.settleOnWorker(closing).settlement == Gate::Settlement::None);
    assert(unlink(path) == 0);
}
