#include <sqlite3.h>
#include "OrotPhysicalClose.hpp"

#include <cassert>
#include <cstdlib>
#include <unistd.h>

int main() {
  char path[] = "/tmp/strict-sqlite-close.XXXXXX";
  const int fd = mkstemp(path);
  assert(fd >= 0);
  close(fd);
  sqlite3 *writer = nullptr;
  sqlite3 *reader = nullptr;
  constexpr int mutex = SQLITE_OPEN_FULLMUTEX;
  assert(sqlite3_open_v2(path, &writer, SQLITE_OPEN_READWRITE | mutex,
                         nullptr) == SQLITE_OK);
  assert(sqlite3_key(writer, "synthetic-only", 14) == SQLITE_OK);
  assert(sqlite3_exec(writer, "CREATE TABLE records(v); INSERT INTO records "
                              "VALUES(1);", nullptr, nullptr, nullptr) ==
         SQLITE_OK);
  assert(sqlite3_open_v2(path, &reader, SQLITE_OPEN_READONLY | mutex,
                         nullptr) == SQLITE_OK);
  assert(sqlite3_key(reader, "synthetic-only", 14) == SQLITE_OK);
  sqlite3_stmt *held = nullptr;
  assert(sqlite3_prepare_v2(reader, "SELECT v FROM records", -1, &held,
                            nullptr) == SQLITE_OK);
  assert(sqlite3_step(held) == SQLITE_ROW);
  auto *const original = reader;
  assert(orot::closePhysical(reader) == SQLITE_BUSY);
  assert(reader == original);
  assert(sqlite3_exec(writer, "INSERT INTO records VALUES(2);", nullptr,
                      nullptr, nullptr) == SQLITE_BUSY);
  assert(sqlite3_finalize(held) == SQLITE_OK);
  assert(orot::closePhysical(reader) == SQLITE_OK);
  assert(reader == nullptr);
  assert(orot::closePhysical(reader) == SQLITE_MISUSE);
  assert(sqlite3_exec(writer, "INSERT INTO records VALUES(2);", nullptr,
                      nullptr, nullptr) == SQLITE_OK);
  assert(orot::closePhysical(writer) == SQLITE_OK);
  assert(unlink(path) == 0);
}
