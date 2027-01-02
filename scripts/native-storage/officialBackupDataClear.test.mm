#import <SQLCipher/SQLCipher.h>
#include "CanonicalStorage/CanonicalConnectionOwner.hpp"
#include "CanonicalStorage/SqliteOpen.hpp"
#include <cassert>
#include <cstdio>
#include <cstdlib>
#include <unistd.h>
#include <fcntl.h>
#include <cerrno>

using namespace orot::storage;
const std::string oldKey(64, 'a'), snapshotKey(64, 'b'), restoredKey(64, 'c');

static QueryResult query(CanonicalConnectionOwner &owner, const std::string &sql) {
    auto ticket = owner.reserveUnscoped();
    assert(ticket);
    return owner.executeUnscoped(std::move(ticket), sql);
}
static double count(CanonicalConnectionOwner &owner, const std::string &table) {
    return std::get<double>(
        query(owner, "SELECT count(*) AS count FROM " + table).rows[0].at("count"));
}
static std::unique_ptr<CanonicalConnectionOwner> connect(const std::string &path, OpenMode mode,
                                                         const std::string &key) {
    auto opened = openEncrypted(path, mode, key);
    assert(opened.usable());
    auto owner = std::make_unique<CanonicalConnectionOwner>(opened.handle);
    query(*owner, "PRAGMA cipher_memory_security=ON");
    return owner;
}
static void close(CanonicalConnectionOwner &owner) {
    owner.retire();
    assert(owner.closeOnWorker() == SQLITE_OK && owner.physicallyClosed());
}
static bool rejectsKey(const std::string &path, const std::string &key) {
    auto probe = connect(path, OpenMode::ReadOnlyExisting, key);
    bool rejected = false;
    try {
        (void)query(*probe, "SELECT count(*) FROM sqlite_schema");
    } catch (const SqliteError &) {
        rejected = true;
    }
    close(*probe);
    return rejected;
}
static void transact(CanonicalConnectionOwner &owner, const std::string &sql) {
    auto lease = owner.reserveTransaction();
    assert(lease && owner.begin(lease));
    auto job = owner.reserveQuery(lease);
    assert(job);
    owner.executeTransaction(lease, *job, sql);
    assert(owner.seal(lease, CanonicalConnectionOwner::Intent::Commit));
    const auto settled = owner.settle(lease);
    assert(settled.controlCode == SQLITE_OK &&
           settled.settlement == CanonicalConnectionOwner::Gate::Settlement::Committed);
}
int main() {
    char directory[] = "/tmp/orot-backup-clear.XXXXXX";
    assert(mkdtemp(directory));
    const std::string root(directory),
        original = root + "/original.db", snapshot = root + "/snapshot.db",
        staged = root + "/staged.db", installed = root + "/installed.db";
    auto live = connect(original, OpenMode::CreateAuthorized, oldKey);
    query(*live, "CREATE TABLE records(v)");
    query(*live, "INSERT INTO records VALUES(7)");
    query(*live, "CREATE TABLE consents(v)");
    query(*live, "INSERT INTO consents VALUES(1)");
    query(*live, "PRAGMA user_version=23");
    sqlite3_int64 changes = 0, total = 0;
    assert(live->verifyOnExecutor([] { return true; },
                                  [&](sqlite3 *db) {
                                      changes = sqlite3_changes64(db);
                                      total = sqlite3_total_changes64(db);
                                      return true;
                                  }));
    auto exportTicket = live->reserveUnscoped();
    assert(exportTicket);
    live->copyOnWorker(std::move(exportTicket), snapshot, snapshotKey);
    assert(live->verifyOnExecutor([] { return true; },
                                  [&](sqlite3 *db) {
                                      return changes == sqlite3_changes64(db) &&
                                             total == sqlite3_total_changes64(db);
                                  }));
    // Closed independently keyed snapshot is the only input to a restore.
    auto checkSnapshot = connect(snapshot, OpenMode::ReadOnlyExisting, snapshotKey);
    assert(count(*checkSnapshot, "records") == 1);
    assert(count(*checkSnapshot, "consents") == 1);
    assert(query(*checkSnapshot, "PRAGMA cipher_integrity_check").rows.empty());
    assert(std::get<double>(
               query(*checkSnapshot, "PRAGMA user_version").rows[0].at("user_version")) == 23);
    assert(rejectsKey(snapshot, oldKey));
    auto importTicket = checkSnapshot->reserveUnscoped();
    assert(importTicket);
    checkSnapshot->copyOnWorker(std::move(importTicket), staged, restoredKey);
    close(*checkSnapshot);
    auto restore = connect(staged, OpenMode::Existing, restoredKey);
    assert(std::get<double>(query(*restore, "PRAGMA user_version").rows[0].at("user_version")) ==
           23);
    transact(*restore, "DELETE FROM consents");
    close(*restore);
    auto stagedCheck = connect(staged, OpenMode::ReadOnlyExisting, restoredKey);
    assert(count(*stagedCheck, "records") == 1 && count(*stagedCheck, "consents") == 0);
    assert(query(*stagedCheck, "PRAGMA cipher_integrity_check").rows.empty());
    close(*stagedCheck);
    // Negative placement: a live original remains and cannot be overwritten.
    assert(access(original.c_str(), F_OK) == 0);
    errno = 0;
    assert(renameatx_np(AT_FDCWD, staged.c_str(), AT_FDCWD, original.c_str(), RENAME_EXCL) == -1 &&
           errno == EEXIST);
    assert(access(staged.c_str(), F_OK) == 0);
    assert(count(*live, "records") == 1 && count(*live, "consents") == 1);
    assert(access(installed.c_str(), F_OK) != 0);
    assert(rename(staged.c_str(), installed.c_str()) == 0);
    assert(rejectsKey(installed, snapshotKey) && rejectsKey(installed, oldKey));
    auto imported = connect(installed, OpenMode::Existing, restoredKey);
    assert(count(*imported, "records") == 1 && count(*imported, "consents") == 0);
    close(*imported);

    // Data-clear deletes only what the original live owner commits. A retired
    // auxiliary cannot borrow the primary's key or admit any late work.
    auto reader = connect(original, OpenMode::ReadOnlyExisting, oldKey);
    assert(count(*reader, "records") == 1);
    close(*reader);
    assert(!reader->reserveUnscoped());
    transact(*live, "DELETE FROM records");
    assert(count(*live, "records") == 0 && count(*live, "consents") == 1);
    close(*live);
    auto reopened = connect(original, OpenMode::ReadOnlyExisting, oldKey);
    assert(count(*reopened, "records") == 0 && count(*reopened, "consents") == 1);
    close(*reopened);
    assert(rejectsKey(original, restoredKey));
    assert(unlink(original.c_str()) == 0 && unlink(snapshot.c_str()) == 0 &&
           unlink(installed.c_str()) == 0);
    assert(rmdir(directory) == 0);
    std::puts("PASS actual stock encrypted sqlite3_backup preserves source counters, staged "
              "restore distinct key + consent removal, existing owner preservation, committed "
              "clear + retired reader + cold reopen");
}
