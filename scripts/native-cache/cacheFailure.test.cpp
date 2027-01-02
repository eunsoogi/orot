#include "SqliteQuery.hpp"
#include <cassert>
#include <iostream>
using namespace orot::storage;
static void fail(sqlite3_context *ctx, int, sqlite3_value **) {
    sqlite3_result_error(ctx, "synthetic failure", -1);
}
static int stop(void *) { return 1; }
int main() {
    sqlite3 *db = nullptr;
    assert(sqlite3_open(":memory:", &db) == SQLITE_OK);
    bool prepare = false;
    try {
        (void)execute(db, "SELECT value FROM absent WHERE ?=? AND ?", {1.0, 1.0, 1.0});
    } catch (const SqliteError &e) {
        prepare = e.code() == SQLITE_ERROR;
    }
    assert(prepare && !sqlite3_next_stmt(db, nullptr));
    assert(sqlite3_create_function(db, "synthetic_error", 3, SQLITE_UTF8, nullptr, fail, nullptr,
                                   nullptr) == SQLITE_OK);
    bool step = false;
    try {
        (void)execute(db, "SELECT synthetic_error(?,?,?)", {1.0, 1.0, 1.0});
    } catch (const SqliteError &e) {
        step = e.code() == SQLITE_ERROR;
    }
    assert(step && !sqlite3_next_stmt(db, nullptr));
    const std::string query = "WITH RECURSIVE n(x) AS (SELECT ? UNION ALL SELECT x+1 FROM n WHERE "
                              "x < ?) SELECT sum(x) + ? AS total FROM n";
    sqlite3_progress_handler(db, 1, stop, nullptr);
    bool interrupted = false;
    try {
        (void)execute(db, query, {1.0, 10000.0, 0.0});
    } catch (const SqliteError &e) {
        interrupted = e.code() == SQLITE_INTERRUPT;
    }
    sqlite3_progress_handler(db, 0, nullptr, nullptr);
    assert(interrupted && !sqlite3_next_stmt(db, nullptr));
    assert(std::get<double>(execute(db, query, {1.0, 2.0, 0.0}).rows[0].at("total")) == 3);
    assert(sqlite3_exec(db, "CREATE TABLE meta(a INTEGER); INSERT INTO meta VALUES(1)", nullptr,
                        nullptr, nullptr) == SQLITE_OK);
    const std::string columns = "SELECT * FROM meta WHERE ?=? AND ?";
    assert(execute(db, columns, {1.0, 1.0, 1.0}).rows[0].fields.size() == 1);
    assert(sqlite3_exec(db, "ALTER TABLE meta ADD COLUMN b TEXT", nullptr, nullptr, nullptr) ==
           SQLITE_OK);
    assert(execute(db, columns, {1.0, 1.0, 1.0}).rows[0].fields.size() == 2);
    assert(!sqlite3_next_stmt(db, nullptr) && sqlite3_close(db) == SQLITE_OK);
    std::cout << "PASS: stock prepare error, step error, interrupt/recovery, fresh metadata and "
                 "finalization\n";
}
