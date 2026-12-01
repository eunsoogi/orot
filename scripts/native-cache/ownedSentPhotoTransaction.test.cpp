#include "OwnedSentPhotoTransaction.h"

#include <cassert>
#include <cstring>
#include <filesystem>
#include <iostream>
#include <stdexcept>
#include <string>

using namespace orot::photo;

namespace {

constexpr auto key = "generated-fixture-key";
constexpr auto reply = "photo-reply:00000000000000000000000000000001";

class Fixture {
  public:
    Fixture(const std::filesystem::path &file, const std::string &password = key) {
        assert(sqlite3_open_v2(file.c_str(), &connection,
                               SQLITE_OPEN_READWRITE | SQLITE_OPEN_CREATE | SQLITE_OPEN_FULLMUTEX,
                               nullptr) == SQLITE_OK);
        assert(sqlite3_key(connection, password.data(), static_cast<int>(password.size())) ==
               SQLITE_OK);
    }

    ~Fixture() { assert(sqlite3_close(connection) == SQLITE_OK); }
    Fixture(const Fixture &) = delete;
    Fixture &operator=(const Fixture &) = delete;

    sqlite3 *connection = nullptr;
};

bool sql(sqlite3 *db, const char *statement) {
    return sqlite3_exec(db, statement, nullptr, nullptr, nullptr) == SQLITE_OK;
}

std::string members(sqlite3 *db) {
    sqlite3_stmt *query = nullptr;
    assert(sqlite3_prepare_v2(db, "SELECT file_id FROM media WHERE reply_id = ? ORDER BY ordinal",
                              -1, &query, nullptr) == SQLITE_OK);
    assert(sqlite3_bind_text(query, 1, reply, -1, SQLITE_STATIC) == SQLITE_OK);
    std::string ordered;
    int status;
    while ((status = sqlite3_step(query)) == SQLITE_ROW) {
        if (!ordered.empty())
            ordered += ",";
        ordered += reinterpret_cast<const char *>(sqlite3_column_text(query, 0));
    }
    assert(status == SQLITE_DONE && sqlite3_finalize(query) == SQLITE_OK);
    return ordered;
}

void seed(const std::filesystem::path &file) {
    Fixture fixture(file);
    auto *db = fixture.connection;
    assert(sql(db, "CREATE TABLE replies (id TEXT PRIMARY KEY);"
                   "CREATE TABLE media (reply_id TEXT, ordinal INTEGER, file_id TEXT UNIQUE,"
                   "PRIMARY KEY(reply_id, ordinal),"
                   "FOREIGN KEY(reply_id) REFERENCES replies(id) DEFERRABLE INITIALLY DEFERRED);"
                   "INSERT INTO replies VALUES ('photo-reply:00000000000000000000000000000001')"));
    sqlite3_stmt *cipher = nullptr;
    assert(sqlite3_prepare_v2(db, "PRAGMA cipher_version", -1, &cipher, nullptr) == SQLITE_OK);
    assert(sqlite3_step(cipher) == SQLITE_ROW && sqlite3_column_bytes(cipher, 0) > 0);
    assert(sqlite3_finalize(cipher) == SQLITE_OK);
}

bool add(sqlite3 *db, int ordinal, const char *fileId, const char *owner = reply) {
    sqlite3_stmt *statement = nullptr;
    assert(sqlite3_prepare_v2(db, "INSERT INTO media VALUES (?, ?, ?)", -1, &statement, nullptr) ==
           SQLITE_OK);
    assert(sqlite3_bind_text(statement, 1, owner, -1, SQLITE_STATIC) == SQLITE_OK);
    assert(sqlite3_bind_int(statement, 2, ordinal) == SQLITE_OK);
    assert(sqlite3_bind_text(statement, 3, fileId, -1, SQLITE_STATIC) == SQLITE_OK);
    const bool inserted = sqlite3_step(statement) == SQLITE_DONE;
    const int final = sqlite3_finalize(statement);
    assert(!inserted || final == SQLITE_OK);
    return inserted;
}

enum class Case {
    valid,
    wrongOwner,
    aliasedOwner,
    noLock,
    existingTransaction,
    busyBegin,
    failedMember,
    retiredDuringWrite,
    retiredAtCommit,
    ignoredFinalizer,
    throwingWrite,
    deferredCommitFailure,
    failedRollback,
    throwAfterCommit
};

bool wantsCommit(Case mode) { return mode == Case::valid || mode == Case::throwAfterCommit; }

void test(const std::filesystem::path &file, Case mode) {
    assert(!std::filesystem::exists(file));
    seed(file);
    Finalize escaped;
    {
        Fixture fixture(file);
        auto *db = fixture.connection;
        assert(sql(db, "PRAGMA foreign_keys = ON"));
        const Primary expected = std::make_shared<PrimaryEpoch>();
        const auto observed = [&]() -> Primary {
            if (mode == Case::wrongOwner)
                return std::make_shared<PrimaryEpoch>();
            if (mode == Case::aliasedOwner)
                return Primary(expected.get(), [](const PrimaryEpoch *) {});
            return expected;
        }();
        if (mode == Case::existingTransaction)
            assert(sql(db, "BEGIN"));
        std::unique_ptr<Fixture> otherWriter;
        if (mode == Case::busyBegin) {
            otherWriter = std::make_unique<Fixture>(file);
            assert(sql(otherWriter->connection, "BEGIN IMMEDIATE"));
        }
        bool current = true;
        bool wrote = false;
        bool locked = false;
        bool quarantined = false;
        if (mode == Case::failedRollback) {
            assert(sqlite3_set_authorizer(
                       db,
                       [](void *, int action, const char *name, const char *, const char *,
                          const char *) {
                           return action == SQLITE_TRANSACTION && std::strcmp(name, "ROLLBACK") == 0
                                      ? SQLITE_DENY
                                      : SQLITE_OK;
                       },
                       nullptr) == SQLITE_OK);
        }
        const auto result = withOwnedSentPhotoTransaction(
            expected,
            [&](const UseLockedHandle &use) {
                locked = true;
                if (mode != Case::noLock)
                    use(db, observed);
                locked = false;
            },
            [&] { return current; },
            [&](sqlite3 *actual) {
                assert(actual == db && !sqlite3_get_autocommit(db) && !wrote);
                wrote = true;
                if (mode == Case::deferredCommitFailure)
                    return add(db, 0, "orphan", "missing-reply");
                assert(add(db, 0, "first"));
                if (mode == Case::failedRollback)
                    return false;
                if (mode == Case::throwingWrite)
                    throw std::runtime_error("synthetic write failure");
                if (mode == Case::retiredDuringWrite)
                    current = false;
                return add(db, 1, mode == Case::failedMember ? "first" : "second");
            },
            [&](const Finalize &finish) {
                escaped = finish;
                if (mode == Case::ignoredFinalizer)
                    return;
                if (mode == Case::retiredAtCommit)
                    current = false;
                if (mode == Case::valid) {
                    std::thread foreign([&] { assert(!finish()); });
                    foreign.join();
                }
                assert(finish() == wantsCommit(mode));
                assert(!finish());
                if (mode == Case::throwAfterCommit)
                    throw std::runtime_error("synthetic callback failure");
            },
            [&] {
                assert(locked && !quarantined);
                quarantined = true;
            });
        const auto expectedResult =
            wantsCommit(mode) ? TransactionResult::committed
                              : (mode == Case::failedRollback ? TransactionResult::uncertain
                                                              : TransactionResult::denied);
        assert(result == expectedResult && quarantined == (mode == Case::failedRollback));
        if (mode == Case::wrongOwner || mode == Case::aliasedOwner || mode == Case::noLock ||
            mode == Case::existingTransaction || mode == Case::busyBegin)
            assert(!wrote);
        else
            assert(wrote);
        if (mode == Case::existingTransaction) {
            assert(!sqlite3_get_autocommit(db));
            assert(sql(db, "ROLLBACK"));
        }
        if (otherWriter)
            assert(sql(otherWriter->connection, "ROLLBACK"));
        if (mode == Case::failedRollback) {
            assert(!sqlite3_get_autocommit(db));
            assert(sqlite3_set_authorizer(db, nullptr, nullptr) == SQLITE_OK);
        } else {
            assert(sqlite3_get_autocommit(db));
        }
    }

    // The original SQLite handle is closed. An escaped finalizer cannot touch
    // it or mask an unexpected commit in the independently reopened file.
    if (escaped)
        assert(!escaped());
    Fixture reopened(file);
    assert(members(reopened.connection) == (wantsCommit(mode) ? "first,second" : ""));
    sqlite3_stmt *count = nullptr;
    assert(sqlite3_prepare_v2(reopened.connection, "SELECT COUNT(*) FROM media", -1, &count,
                              nullptr) == SQLITE_OK);
    assert(sqlite3_step(count) == SQLITE_ROW &&
           sqlite3_column_int(count, 0) == (wantsCommit(mode) ? 2 : 0));
    assert(sqlite3_finalize(count) == SQLITE_OK);
    Fixture wrongKey(file, "wrong-generated-key");
    assert(!sql(wrongKey.connection, "SELECT * FROM replies"));
}

} // namespace

int main(int argc, char **argv) {
    assert(argc == 2);
    int index = 0;
    for (auto mode :
         {Case::valid, Case::wrongOwner, Case::aliasedOwner, Case::noLock,
          Case::existingTransaction, Case::busyBegin, Case::failedMember, Case::retiredDuringWrite,
          Case::retiredAtCommit, Case::ignoredFinalizer, Case::throwingWrite,
          Case::deferredCommitFailure, Case::failedRollback, Case::throwAfterCommit}) {
        test(std::filesystem::path(argv[1]) / (std::to_string(index++) + ".sqlite"), mode);
    }
    std::cout << "PASS: " << index << " generated SQLCipher photo transactions reopened\n";
}
