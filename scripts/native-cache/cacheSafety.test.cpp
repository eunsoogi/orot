#include "SqliteQuery.hpp"
#include <cassert>
#include <iostream>
using namespace orot::storage;
const std::string query = "SELECT value FROM records WHERE id = ? AND ? = ?";
void exec(sqlite3 *db, const char *sql) {
    assert(sqlite3_exec(db, sql, nullptr, nullptr, nullptr) == SQLITE_OK);
}
std::vector<std::string> run(sqlite3 *db, const std::string &sql = query) {
    auto result = execute(db, sql, {1.0, 2.0, 2.0});
    std::vector<std::string> rows;
    for (const auto &row : result.rows)
        rows.push_back(std::get<std::string>(row.at("value")));
    assert(!sqlite3_next_stmt(db, nullptr));
    return rows;
}
int main() {
    sqlite3 *db = nullptr;
    assert(sqlite3_open(":memory:", &db) == SQLITE_OK);
    exec(db, "CREATE TABLE records(id INTEGER, value TEXT); INSERT INTO records VALUES(1,'first')");
    assert(run(db) == std::vector<std::string>{"first"});
    assert(run(db) == std::vector<std::string>{"first"});
    exec(db, "DELETE FROM records");
    assert(run(db).empty());
    exec(db, "INSERT INTO records VALUES(1,'next'); BEGIN; DELETE FROM records");
    assert(run(db).empty());
    exec(db, "ROLLBACK");
    assert(run(db) == std::vector<std::string>{"next"});
    exec(db, "ALTER TABLE records ADD COLUMN extra TEXT");
    assert(run(db) == std::vector<std::string>{"next"});
    assert(execute(db, query, {1.0, 2.0}).rows.empty()); // unbound value remains NULL.
    assert(execute(db, query).rows.empty());
    bool range = false;
    try {
        (void)execute(db, query, {1.0, 2.0, 2.0, 9.0});
    } catch (const SqliteError &error) {
        range = error.code() == SQLITE_RANGE;
    }
    assert(range && !sqlite3_next_stmt(db, nullptr));
    assert(run(db, query + " /* alternate */") == std::vector<std::string>{"next"});
    assert(run(db) == std::vector<std::string>{"next"});
    assert(sqlite3_close(db) == SQLITE_OK);
    std::cout << "PASS: stock prepare, mutation visibility, rollback, schema, bindings, range "
                 "error and physical close\n";
}
