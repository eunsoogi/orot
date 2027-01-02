// Exercise the Orot SqlValue contract against official SQLCipher, without JSI.
#import <SQLCipher/SQLCipher.h>
#include "CanonicalStorage/SqliteQuery.hpp"
#include "CanonicalStorage/SqliteOpen.hpp"
#include <cassert>
#include <cstdio>
#include <cstdlib>
#include <string>
#include <filesystem>
#include <unistd.h>

using namespace orot::storage;

int main() {
    sqlite3 *db = nullptr;
    assert(sqlite3_open(":memory:", &db) == SQLITE_OK);
    const auto create = execute(db, "CREATE TABLE t(a TEXT,b BLOB,c REAL,d INTEGER,e TEXT)");
    assert(create.rows.empty());
    const std::string text("환자\0🌱", 11);
    const Blob blob{0, 1, 255, 32};
    const auto inserted = execute(db, "INSERT INTO t VALUES(?,?,?,?,?) RETURNING a,b,c,d,e",
                                  {text, blob, 2.5, true, nullptr});
    assert(inserted.rowsAffected == 1 && inserted.rows.size() == 1);
    const auto &row = inserted.rows.front();
    assert(std::get<std::string>(row.at("a")) == text);
    assert(std::get<Blob>(row.at("b")) == blob);
    assert(std::get<double>(row.at("c")) == 2.5);
    assert(std::get<double>(row.at("d")) == 1.0);
    assert(std::holds_alternative<std::nullptr_t>(row.at("e")));
    const auto numberTypes = execute(db, "SELECT typeof(?) AS i, typeof(?) AS r", {7.0, 2.5});
    assert(std::get<std::string>(numberTypes.rows.at(0).at("i")) == "integer" &&
           std::get<std::string>(numberTypes.rows.at(0).at("r")) == "real");
    const auto empty = execute(db, "SELECT ? AS value, typeof(?) AS type", {Blob{}, Blob{}});
    assert(std::get<Blob>(empty.rows.at(0).at("value")).empty());
    assert(std::get<std::string>(empty.rows.at(0).at("type")) == "blob");
    const auto ordered = execute(db, "SELECT 1 AS z, 2 AS a, 3 AS z");
    assert(ordered.rows.front().fields[0].first == "z" &&
           ordered.rows.front().fields[1].first == "a" &&
           std::get<double>(ordered.rows.front().at("z")) == 3);
    const auto multi = execute(db, "SELECT 1 AS first; -- same connection\n SELECT 2 AS second;");
    assert(multi.rows.size() == 2 && std::get<double>(multi.rows.at(0).at("first")) == 1 &&
           std::get<double>(multi.rows.at(1).at("second")) == 2);
    bool failed = false;
    try {
        (void)execute(db, "SELECT ?");
    } catch (...) {
        failed = true;
    }
    // Unbound SQLite parameters retain standard NULL behavior; no app-imposed guard.
    assert(!failed);
    try {
        (void)execute(db, "SELECT * FROM missing_table");
    } catch (const SqliteError &error) {
        failed = error.code() == SQLITE_ERROR;
    }
    assert(failed);
    assert(sqlite3_next_stmt(db, nullptr) == nullptr);
    assert(sqlite3_close(db) == SQLITE_OK);
    char folder[] = "/tmp/orot-official-open.XXXXXX";
    assert(mkdtemp(folder));
    const std::string path = std::string(folder) + "/synthetic.db";
    auto missing = openEncrypted(path, OpenMode::Existing, "synthetic-only");
    assert(!missing.usable() && !missing.handle && !std::filesystem::exists(path));
    auto created = openEncrypted(path, OpenMode::CreateAuthorized, "synthetic-only");
    assert(created.usable());
    execute(created.handle, "CREATE TABLE t(v); INSERT INTO t VALUES(1)");
    assert(orot::closePhysical(created.handle) == SQLITE_OK);
    auto existing = openEncrypted(path, OpenMode::ReadOnlyExisting, "synthetic-only");
    assert(existing.usable() && sqlite3_db_readonly(existing.handle, "main") == 1);
    assert(std::get<double>(
               execute(existing.handle, "SELECT sum(v) AS total FROM t").rows.at(0).at("total")) ==
           1);
    assert(orot::closePhysical(existing.handle) == SQLITE_OK);
    auto wrong = openEncrypted(path, OpenMode::ReadOnlyExisting, "synthetic-wrong");
    assert(wrong.usable()); // A handle is NOT authentication: only a successful checked read is.
    bool wrongKeyDenied = false;
    try {
        (void)execute(wrong.handle, "SELECT sum(v) FROM t");
    } catch (const SqliteError &error) {
        wrongKeyDenied = error.code() == SQLITE_NOTADB;
    }
    assert(wrongKeyDenied && orot::closePhysical(wrong.handle) == SQLITE_OK);
    std::filesystem::remove(path);
    std::filesystem::remove(folder);
    std::puts("PASS official SQLCipher Orot typed query, RETURNING, blob/text/null, failure "
              "cleanup and explicit open modes");
}
