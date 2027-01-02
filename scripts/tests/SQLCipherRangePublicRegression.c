// Public stock SQLite range behavior actually available to the application.
// Internal pager reference counts are not modified through private structures.
#include <SQLCipher/sqlite3.h>
#include <assert.h>
#include <stdio.h>

int main(void) {
    sqlite3 *db = NULL;
    assert(sqlite3_open(":memory:", &db) == SQLITE_OK);
    sqlite3_stmt *statement = NULL;
    assert(sqlite3_prepare_v2(db,
                              "WITH values_(n) AS (VALUES(1),(2),(3)) SELECT ntile(4294967296) "
                              "OVER(ORDER BY n) FROM values_",
                              -1, &statement, NULL) == SQLITE_OK);
    for (int expected = 1; expected <= 3; ++expected) {
        assert(sqlite3_step(statement) == SQLITE_ROW);
        assert(sqlite3_column_int64(statement, 0) == expected);
    }
    assert(sqlite3_step(statement) == SQLITE_DONE);
    assert(sqlite3_finalize(statement) == SQLITE_OK);
    // Synthetic test-only allocation ceiling: the deliberately oversized
    // public request must fail before allocation, never wrap to a tiny blob.
    sqlite3_limit(db, SQLITE_LIMIT_LENGTH, 1024 * 1024);
    statement = NULL;
    const int prepared =
        sqlite3_prepare_v2(db, "SELECT json_array(zeroblob(4294967297))", -1, &statement, NULL);
    if (prepared == SQLITE_OK) {
        const int oversized = sqlite3_step(statement);
        assert(oversized == SQLITE_TOOBIG || oversized == SQLITE_NOMEM);
        assert(sqlite3_finalize(statement) == oversized);
    } else {
        assert(prepared == SQLITE_TOOBIG || prepared == SQLITE_NOMEM);
        if (statement)
            sqlite3_finalize(statement);
    }
    assert(!sqlite3_next_stmt(db, NULL));
    assert(sqlite3_close(db) == SQLITE_OK);
    puts("PASS official stock public wide ntile and oversized JSON input failure");
}
