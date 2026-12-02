#include <sqlite3.h>
#include "OrotWorkerTransaction.hpp"
#include "OPBridge.hpp"
#include <cassert>
#include <cstdio>
#include <cstdlib>
#include <exception>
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

static void assertTemporaryFtsSearch(Gate &gate, sqlite3 *db, const char *placeholders,
                                     const std::vector<opsqlite::JSVariant> &rows) {
    // Mirror the protected search's memory-only TEMP corpus and its worker statement boundaries.
    execute(db, "PRAGMA temp_store = MEMORY");
    const auto lease = gate.reserveBegin();
    assert(gate.beginOnWorker(lease));
    const auto run = [&](const char *stage, auto operation) {
        const auto job = gate.submit(lease);
        assert(job);
        try {
            assert(gate.executeOnWorker(lease, *job, operation));
            return true;
        } catch (const std::exception &error) {
            std::fprintf(stderr, "Temporary FTS %s: %s\n", stage, error.what());
            return false;
        }
    };
    assert(run("CREATE", [&] {
        (void)opsqlite::opsqlite_execute(db,
                                         "CREATE VIRTUAL TABLE temp.rag_fts_query_1 USING "
                                         "fts5(chunk_id UNINDEXED, body, tokenize = 'unicode61')",
                                         nullptr);
    }));
    assert(run("INSERT", [&] {
        const std::string insert =
            std::string("INSERT INTO temp.rag_fts_query_1 (chunk_id, body) VALUES ") + placeholders;
        (void)opsqlite::opsqlite_execute(db, insert, &rows);
    }));
    const bool matched = run("MATCH", [&] {
        const std::vector<opsqlite::JSVariant> values{std::string("\"sleep\"*"), 3.0};
        const auto result = opsqlite::opsqlite_execute(
            db,
            "SELECT chunk_id FROM temp.rag_fts_query_1 WHERE body MATCH ? "
            "ORDER BY bm25(rag_fts_query_1) ASC, chunk_id ASC LIMIT ?",
            &values);
        assert(result.rows.size() == 1);
        assert(std::get<std::string>(result.rows[0][0]) == "synthetic-match");
    });
    // Cleanup also runs after a failed MATCH, so measure both outcomes independently.
    const bool dropped = run("DROP", [&] {
        (void)opsqlite::opsqlite_execute(db, "DROP TABLE IF EXISTS temp.rag_fts_query_1", nullptr);
    });
    assert(gate.seal(lease, Gate::Intent::Commit, true));
    const auto result = gate.settleOnWorker(lease);
    assert(matched && dropped);
    assert(result.settlement == Gate::Settlement::Committed && result.controlCode == SQLITE_OK);
    const auto leftovers = opsqlite::opsqlite_execute(
        db, "SELECT name FROM temp.sqlite_schema WHERE name GLOB 'rag_fts_query_1*'", nullptr);
    assert(leftovers.rows.empty());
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
    // Mirror the canonical checkpoint DDL and read proof in the same leased
    // SQLCipher transaction before any aggregate status statement can run.
    execute(writer, "CREATE TABLE healthkit_sync_checkpoints (checkpoint_key TEXT PRIMARY KEY NOT "
                    "NULL, value TEXT NOT NULL, updated_at TEXT NOT NULL)");
    const auto verifyCheckpoint = [&](bool valid) {
        const auto owner = gate.reserveBegin();
        assert(gate.beginOnWorker(owner));
        const auto verify = gate.submit(owner);
        assert(verify && gate.executeOnWorker(owner, *verify, [&] {
            const auto schema = opsqlite::opsqlite_execute(
                writer,
                "SELECT sql FROM main.sqlite_schema "
                "WHERE type = 'table' AND name = 'healthkit_sync_checkpoints' "
                "AND NOT EXISTS (SELECT 1 FROM main.sqlite_schema WHERE type = 'trigger' AND "
                "lower(tbl_name) = 'healthkit_sync_checkpoints') "
                "AND NOT EXISTS (SELECT 1 FROM sqlite_temp_schema WHERE type = 'trigger' AND "
                "lower(tbl_name) = 'healthkit_sync_checkpoints') "
                "AND NOT EXISTS (SELECT 1 FROM main.sqlite_schema AS t, "
                "pragma_foreign_key_list(t.name, 'main') AS fk "
                "WHERE t.type = 'table' AND lower(fk.\"table\") = 'healthkit_sync_checkpoints')",
                nullptr);
            assert(schema.rows.size() == (valid ? 1 : 0));
        }));
        assert(gate.seal(owner, Gate::Intent::Commit, true));
        assert(gate.settleOnWorker(owner).settlement == Gate::Settlement::Committed);
    };
    verifyCheckpoint(true);
    execute(writer, "CREATE TABLE checkpoint_dependent (key TEXT REFERENCES "
                    "healthkit_sync_checkpoints(checkpoint_key))");
    verifyCheckpoint(false);
    const auto checkVersion = [&](int expected) {
        sqlite3_stmt *stmt = nullptr;
        assert(sqlite3_prepare_v2(writer, "PRAGMA user_version", -1, &stmt, nullptr) == SQLITE_OK);
        assert(sqlite3_step(stmt) == SQLITE_ROW && sqlite3_column_int(stmt, 0) == expected);
        assert(sqlite3_finalize(stmt) == SQLITE_OK);
    };
    checkVersion(20);
    // An existing attachment must stay outside the checkpoint proof even when
    // no ATTACH statement occurs inside the leased transaction.
    execute(writer, "ATTACH ':memory:' AS auxiliary");
    execute(writer, "CREATE TABLE auxiliary.parent (id INTEGER PRIMARY KEY)");
    execute(writer, "CREATE TABLE auxiliary.records (parent INTEGER REFERENCES parent(id))");
    for (const char *forbidden :
         {"PRAGMA schema_version=40", "PRAGMA temp_store=MEMORY", "PRAGMA writable_schema=ON",
          "PRAGMA journal_mode=WAL", "PRAGMA rekey='synthetic-not-used'",
          "PRAGMA temp.data_version=1", "PRAGMA temp.schema_version", "PRAGMA foreign_keys=OFF",
          "PRAGMA auxiliary.foreign_key_list(records)",
          "PRAGMA temp.foreign_key_list(records)", "PRAGMA foreign_key_list(records)",
          "PRAGMA main.foreign_key_list", "SAVEPOINT forbidden", "ATTACH ':memory:' AS forbidden",
          "DETACH temp"}) {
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
    assertTemporaryFtsSearch(gate, writer, "(?, ?), (?, ?)",
                             {std::string("synthetic-match"), std::string("sleep diary"),
                              std::string("synthetic-other"), std::string("appointment")});
    // The backup memory probe's live-source check uses the same search with one chunk.
    assertTemporaryFtsSearch(gate, writer, "(?, ?)",
                             {std::string("synthetic-match"), std::string("sleep diary")});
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
