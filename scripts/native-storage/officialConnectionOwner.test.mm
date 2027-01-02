#import <SQLCipher/SQLCipher.h>
#include "CanonicalStorage/CanonicalConnectionOwner.hpp"
#include <cassert>
#include <cstdio>
#include <cstdlib>
#include <unistd.h>

using namespace orot::storage;

int main() {
    sqlite3 *db = nullptr;
    assert(sqlite3_open(":memory:", &db) == SQLITE_OK);
    CanonicalConnectionOwner owner(db);
    auto create = owner.reserveUnscoped();
    assert(create);
    assert(owner.executeUnscoped(std::move(create), "CREATE TABLE records(v)").rows.empty());
    auto writer = owner.reserveTransaction();
    assert(writer && owner.begin(writer));
    assert(!owner.reserveUnscoped());
    assert(!owner.withProtectedReadFence([] { return true; }, [](sqlite3 *) { return true; }));
    auto job = owner.reserveQuery(writer);
    assert(job);
    assert(owner.executeTransaction(writer, *job, "INSERT INTO records VALUES(7)").rowsAffected ==
           1);
    assert(owner.seal(writer, orot::WorkerTransaction::Intent::Commit, true));
    assert(owner.settle(writer).settlement == orot::WorkerTransaction::Settlement::Committed);
    auto read = owner.reserveUnscoped();
    assert(read);
    assert(
        std::get<double>(
            owner.executeUnscoped(std::move(read), "SELECT v FROM records").rows.at(0).at("v")) ==
        7);
    // Stale unscoped work is stopped before SQLite dispatch by the same native
    // generation that interrupts a running statement.
    auto stale = owner.reserveUnscoped();
    assert(stale);
    owner.interrupt();
    bool interrupted = false;
    try {
        (void)owner.executeUnscoped(std::move(stale), "SELECT v FROM records");
    } catch (...) {
        interrupted = true;
    }
    assert(interrupted);
    auto next = owner.reserveUnscoped();
    assert(next &&
           owner.executeUnscoped(std::move(next), "SELECT v FROM records").rows.size() == 1);
    bool current = true;
    assert(owner.withProtectedReadFence(
        [&] { return current; }, [](sqlite3 *fenced) { return !sqlite3_get_autocommit(fenced); }));
    assert(owner.verifyOnExecutor(
        [&] { return current; },
        [](sqlite3 *verifying) { return sqlite3_get_autocommit(verifying); }));
    assert(!owner.withProtectedReadFence([&] { return current; },
                                         [&](sqlite3 *) {
                                             current = false;
                                             return true;
                                         }));
    auto queued = owner.reserveUnscoped();
    assert(queued);
    owner.retire();
    assert(!owner.reserveUnscoped());
    assert(owner.closeOnWorker() == SQLITE_OK && owner.physicallyClosed());
    bool denied = false;
    try {
        (void)owner.executeUnscoped(std::move(queued), "SELECT v FROM records");
    } catch (...) {
        denied = true;
    }
    assert(denied);
    assert(!owner.live());
    // The file-level fence excludes other physical connections, not only
    // queued jobs sharing one handle. This exercises stock SQLCipher directly.
    char file[] = "/tmp/orot-fence.XXXXXX";
    int created = mkstemp(file);
    assert(created >= 0);
    close(created);
    sqlite3 *a = nullptr, *b = nullptr;
    assert(sqlite3_open(file, &a) == SQLITE_OK && sqlite3_open(file, &b) == SQLITE_OK);
    assert(sqlite3_exec(a, "CREATE TABLE f(v)", nullptr, nullptr, nullptr) == SQLITE_OK);
    CanonicalConnectionOwner fileOwner(a);
    assert(fileOwner.withProtectedReadFence([] { return true; },
                                            [&](sqlite3 *) {
                                                return sqlite3_exec(b, "INSERT INTO f VALUES(1)",
                                                                    nullptr, nullptr,
                                                                    nullptr) == SQLITE_BUSY;
                                            }));
    assert(sqlite3_exec(b, "INSERT INTO f VALUES(1)", nullptr, nullptr, nullptr) == SQLITE_OK);
    assert(sqlite3_close(b) == SQLITE_OK);
    fileOwner.retire();
    assert(fileOwner.closeOnWorker() == SQLITE_OK);
    assert(unlink(file) == 0);
    std::puts(
        "PASS Orot exact connection owner, scoped transaction, interrupt and physical retirement");
}
