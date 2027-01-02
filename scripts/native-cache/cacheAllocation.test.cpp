#include "SqliteQuery.hpp"
using namespace orot::storage;
#include <cassert>
#include <cstdlib>
#include <iostream>
#include <new>
static long remaining = -1;
void *operator new(std::size_t size) {
    if (remaining == 0)
        throw std::bad_alloc();
    if (remaining > 0)
        --remaining;
    if (void *p = std::malloc(size))
        return p;
    throw std::bad_alloc();
}
void operator delete(void *p) noexcept { std::free(p); }
void operator delete(void *p, std::size_t) noexcept { std::free(p); }
int main() {
    sqlite3 *db = nullptr;
    assert(sqlite3_open(":memory:", &db) == SQLITE_OK);
    int failures = 0, successes = 0;
    const std::vector<Value> bindings{std::string(160, 'x'), 1.0, 1.0};
    for (long point = 0; point < 24; ++point) {
        remaining = point;
        try {
            auto result = execute(db, "SELECT ? AS value WHERE ?=?", bindings);
            remaining = -1;
            assert(result.rows.size() == 1);
            ++successes;
        } catch (const std::bad_alloc &) {
            remaining = -1;
            ++failures;
        }
        remaining = -1;
        // C++ allocation failure in result conversion must finalize stock
        // SQLite's actual statement and preserve the next valid operation.
        assert(!sqlite3_next_stmt(db, nullptr));
    }
    assert(failures > 0 && successes > 0);
    assert(sqlite3_close(db) == SQLITE_OK);
    std::cout << "PASS: allocation-fault cleanup, failures=" << failures
              << " successes=" << successes << '\n';
}
