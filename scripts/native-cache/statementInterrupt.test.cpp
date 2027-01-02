#include <SQLCipher/sqlite3.h>
#include "SqliteQuery.hpp"
#include "OrotStatementInterrupt.hpp"

#include <cassert>
#include <chrono>
#include <cstdio>
#include <exception>
#include <string>
#include <future>
#include <thread>

// #4065: a screen reader statement handed to its worker before the writer's
// COMMIT interrupts it must not start afterwards and hold the shared lock past
// the writer's 120 ms commit wait. Synthetic file and key only.
using Clock = std::chrono::steady_clock;
using orot::StatementInterrupt;

namespace {

constexpr int mutex = SQLITE_OPEN_FULLMUTEX;
// About a second of reading (8000 x 8000 rows) while holding the shared lock.
const std::string slowRead = "SELECT count(*) FROM t a, t b";

sqlite3 *open(const std::string &path, int flags) {
    sqlite3 *db = nullptr;
    assert(sqlite3_open_v2(path.c_str(), &db, flags | mutex, nullptr) == SQLITE_OK);
    assert(sqlite3_key(db, "synthetic-only", 14) == SQLITE_OK);
    return db;
}

void exec(sqlite3 *db, const char *sql) {
    assert(sqlite3_exec(db, sql, nullptr, nullptr, nullptr) == SQLITE_OK);
}

struct Outcome {
    bool interrupted = false;
    long long ms = 0;
};

// The worker side of the official app adapter's async execute.
Outcome runOnWorker(StatementInterrupt &interrupts, sqlite3 *reader,
                    StatementInterrupt::Generation handedOver, const std::string &sql) {
    const auto started = Clock::now();
    Outcome outcome;
    try {
        interrupts.run(reader, handedOver, [&] { return orot::storage::execute(reader, sql); });
    } catch (const std::exception &error) {
        outcome.interrupted = std::string(error.what()).find("interrupted") != std::string::npos;
        assert(outcome.interrupted);
    }
    outcome.ms =
        std::chrono::duration_cast<std::chrono::milliseconds>(Clock::now() - started).count();
    return outcome;
}

// A writer COMMIT while a reader statement that was handed over before the
// interrupt starts only afterwards (late worker start).
int commitWithLateReader(const std::string &path, bool generations) {
    sqlite3 *writer = open(path, SQLITE_OPEN_READWRITE);
    sqlite3 *reader = open(path, SQLITE_OPEN_READONLY);
    exec(writer, "PRAGMA busy_timeout = 120");
    StatementInterrupt interrupts;
    exec(writer, "BEGIN");
    exec(writer, "UPDATE t SET v = v + 1 WHERE rowid = 1");
    // Stock SQLCipher derives each connection's key at first read; prime
    // it before testing the worker handoff, or wall-clock KDF time can
    // make COMMIT run before the late reader acquires anything.
    exec(reader, "SELECT count(*) FROM t");
    const auto handedOver = interrupts.handOver();
    std::promise<void> mayStart, settledRead, mayClose;
    auto start = mayStart.get_future(), read = settledRead.get_future(),
         stop = mayClose.get_future();
    std::thread worker([&] {
        start.wait();
        const auto hold = [&] {
            exec(reader, "BEGIN");
            return orot::storage::execute(reader, "SELECT count(*) FROM t");
        };
        bool held = false;
        try {
            if (generations)
                (void)interrupts.run(reader, handedOver, hold);
            else
                (void)hold();
            held = true;
        } catch (const std::exception &error) {
            assert(generations &&
                   std::string(error.what()).find("interrupted") != std::string::npos);
        }
        settledRead.set_value();
        stop.wait();
        if (held)
            exec(reader, "ROLLBACK");
    });
    if (generations)
        interrupts.interrupt(reader);
    else
        sqlite3_interrupt(reader);
    mayStart.set_value();
    read.wait(); // actual read transaction acquired or exact handoff rejected
    const int commit = sqlite3_exec(writer, "COMMIT", nullptr, nullptr, nullptr);
    if (commit != SQLITE_OK)
        exec(writer, "ROLLBACK");
    mayClose.set_value();
    worker.join();
    assert(sqlite3_close_v2(reader) == SQLITE_OK);
    assert(sqlite3_close_v2(writer) == SQLITE_OK);
    return commit;
}

} // namespace

int main(int argc, char **argv) {
    assert(argc == 2);
    const std::string path = std::string(argv[1]) + "/statement-interrupt.sqlite";
    {
        sqlite3 *seed = open(path, SQLITE_OPEN_READWRITE | SQLITE_OPEN_CREATE);
        exec(seed, "CREATE TABLE t(v INTEGER); WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL "
                   "SELECT i + 1 FROM n WHERE i < 8000) INSERT INTO t SELECT i FROM n;");
        assert(sqlite3_close_v2(seed) == SQLITE_OK);
    }
    sqlite3 *reader = open(path, SQLITE_OPEN_READONLY);
    StatementInterrupt interrupts;

    // Handed over, then interrupted before the worker starts it: never runs.
    auto handedOver = interrupts.handOver();
    interrupts.interrupt(reader);
    auto outcome = runOnWorker(interrupts, reader, handedOver, slowRead);
    assert(outcome.interrupted && outcome.ms < 50);

    // Interrupted while running: stops.
    handedOver = interrupts.handOver();
    std::thread running([&] { outcome = runOnWorker(interrupts, reader, handedOver, slowRead); });
    std::this_thread::sleep_for(std::chrono::milliseconds(50));
    interrupts.interrupt(reader);
    running.join();
    assert(outcome.interrupted && outcome.ms < 500);

    // Handed over after the interrupt: runs normally, and the connection has
    // no progress handler left afterwards.
    handedOver = interrupts.handOver();
    const auto rows = interrupts.run(reader, handedOver, [&] {
        return orot::storage::execute(reader, "SELECT count(*) AS n FROM t");
    });
    assert(rows.rows.size() == 1);
    exec(reader, "SELECT count(*) FROM t");
    assert(sqlite3_close_v2(reader) == SQLITE_OK);

    // Without generations a late-starting reader fails the COMMIT; with them
    // the COMMIT saves.
    assert(commitWithLateReader(path, false) == SQLITE_BUSY);
    assert(commitWithLateReader(path, true) == SQLITE_OK);
    std::printf("Statement interrupt: 4 cases passed\n");
    return 0;
}
