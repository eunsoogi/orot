// Existing Orot ownership primitives backed by the official SQLCipher public API.
// Run on the native-host SQLCipher SwiftPM lane, using a synthetic database only.
#import <SQLCipher/SQLCipher.h>
#include "CanonicalStorage/OrotWorkerTransaction.hpp"
#include "CanonicalStorage/OrotPhysicalClose.hpp"
#include "CanonicalStorage/OrotStatementInterrupt.hpp"
#include <cassert>
#include <cstdio>
#include <cstdlib>
#include <unistd.h>

using Gate = orot::WorkerTransaction;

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
    char path[] = "/tmp/orot-official-transaction.XXXXXX";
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
    const auto foreign = other.reserveBegin();
    assert(!gate.beginOnWorker(foreign));
    assert(gate.beginOnWorker(lease));
    assert(!gate.beginOnWorker(lease));
    const auto queued = gate.submit(lease);
    assert(queued && !gate.seal(lease, Gate::Intent::Commit, true));
    execute(reader, "BEGIN");
    assert(count(reader) == 0);
    assert(gate.seal(lease, Gate::Intent::Commit));
    assert(!gate.submit(lease));
    assert(gate.settleOnWorker(lease).settlement == Gate::Settlement::None);
    assert(gate.executeOnWorker(lease, *queued,
                                [&] { execute(writer, "INSERT INTO records VALUES (7)"); }));
    const auto blocked = gate.settleOnWorker(lease);
    assert(blocked.controlCode == SQLITE_BUSY &&
           blocked.settlement == Gate::Settlement::RolledBack);
    execute(reader, "ROLLBACK");
    assert(count(writer) == 0);
    const auto good = gate.reserveBegin();
    assert(gate.beginOnWorker(good));
    const auto put = gate.submit(good);
    assert(put && gate.executeOnWorker(good, *put,
                                       [&] { execute(writer, "INSERT INTO records VALUES (7)"); }));
    assert(gate.seal(good, Gate::Intent::Commit));
    assert(gate.settleOnWorker(good).settlement == Gate::Settlement::Committed);
    assert(count(reader) == 1);
    const auto denied = gate.reserveBegin();
    assert(gate.beginOnWorker(denied));
    const auto control = gate.submit(denied);
    assert(control && gate.executeOnWorker(denied, *control, [&] {
        // An exposed transaction callback never controls the owner's transaction.
        assert(sqlite3_exec(writer, "COMMIT", nullptr, nullptr, nullptr) == SQLITE_AUTH);
    }));
    assert(gate.seal(denied, Gate::Intent::Commit));
    const auto refusal = gate.settleOnWorker(denied);
    assert(refusal.settlement == Gate::Settlement::RolledBack &&
           refusal.controlCode == SQLITE_AUTH);
    sqlite3_stmt *held = nullptr;
    assert(sqlite3_prepare_v2(writer, "SELECT value FROM records", -1, &held, nullptr) ==
           SQLITE_OK);
    auto *const original = writer;
    gate.retireBeforeClose();
    assert(orot::closePhysical(writer) == SQLITE_BUSY && writer == original);
    assert(sqlite3_finalize(held) == SQLITE_OK);
    assert(orot::closePhysical(writer) == SQLITE_OK && writer == nullptr);
    assert(orot::closePhysical(reader) == SQLITE_OK && reader == nullptr);
    std::puts("PASS official SQLCipher owner settlement, owner-specific physical close, no stale "
              "receipt");
    return 0;
}
