#import <Foundation/Foundation.h>
#import <Security/Security.h>

#include "CanonicalDatabaseFactory.h"
#include "canonicalStartupHostFixture.h"
#include "JSCRuntime.h"
#include "OPSqlite.hpp"
#include "OrotCanonicalLocalOpen.hpp"
#include <cassert>
#include <filesystem>
#include <fstream>
#include <iostream>
#include <sqlite3.h>
#include <utility>
#include <vector>

namespace jsi = facebook::jsi;
namespace react = facebook::react;

extern void
OrotInstallCanonicalDatabaseFactory(jsi::Runtime &,
                                    const std::shared_ptr<opsqlite::OrotLocalRuntimeHolder> &);

namespace {
struct FailedOpen {
    jsi::Runtime *runtime = nullptr;
    sqlite3 *partialHandle = nullptr;
    bool physicallyClosed = false;
} failure;
int markerlessOpenCount = 0;
} // namespace

// The runner wraps only the installed bridge translation unit. SQLite still
// performs both calls, including allocating the error handle for CANTOPEN.
extern "C" int OrotObserveOpen(const char *path, sqlite3 **handle, int flags, const char *vfs) {
    if (!fixtureMarker) {
        ++markerlessOpenCount;
        assert((flags & SQLITE_OPEN_CREATE) == 0);
    }
    if ([fixtureMarker isEqualToString:@"pending"])
        assert(protectedFiles.contains(path) && "SQLite opened before pending file protection");
    const int status = sqlite3_open_v2(path, handle, flags, vfs);
    if (status == SQLITE_OK) maybeInsertLateSidecar(path);
    if (failure.runtime) {
        assert(status == SQLITE_CANTOPEN);
        assert((flags & SQLITE_OPEN_CREATE) == 0);
        assert(*handle && !failure.partialHandle);
        failure.partialHandle = *handle;
    }
    return status;
}

extern "C" int OrotObserveClose(sqlite3 *handle) {
    if (!failure.runtime)
        return sqlite3_close_v2(handle);

    assert(handle == failure.partialHandle && !failure.physicallyClosed);
    // While the failed connection still exists, the same public entry must
    // refuse another reservation, even if it is invoked synchronously here.
    auto &runtime = *failure.runtime;
    evaluate(runtime, R"JS(
      var rejectedWhileClosing = false;
      try { __orotOpenReadyDatabase(); } catch (error) {
        rejectedWhileClosing = /already reserved/.test(error.message);
      }
    )JS");
    assert(runtime.global().getProperty(runtime, "rejectedWhileClosing").getBool());
    // An error handle never escaped setup or acquired a statement or backup.
    assert(sqlite3_next_stmt(handle, nullptr) == nullptr);
    const int status = sqlite3_close_v2(handle);
    assert(status == SQLITE_OK);
    failure.physicallyClosed = true;
    return status;
}

namespace {
// Begin with neither a database file nor a ready marker. A startup interrupted
// before SQLite opens must leave the folder empty and allow the same owner to retry.
void verifyFirstInstall(const std::filesystem::path &folder) {
    assert(std::filesystem::create_directory(folder));
    const auto path = folder / "orot-secure.db";
    auto runtime = facebook::jsc::makeJSCRuntime();
    auto executor = std::make_shared<Executor>();
    auto generation = opsqlite::install(*runtime, executor, folder.c_str(), "");
    auto holder = std::make_shared<opsqlite::OrotLocalRuntimeHolder>(*runtime, executor, generation,
                                                                     folder.string());
    OrotSetCanonicalStartupProtected(true);
    OrotInstallCanonicalDatabaseFactory(*runtime, holder);
    fixtureMarker = @"pending";
    evaluate(*runtime, R"JS(
      var startup = null, failure = null;
      const create = () => __orotOpenPendingDatabase().then(
        offer => startup = offer, error => failure = error);
      create();
    )JS");
    OrotSetCanonicalStartupProtected(false);
    executor->drain(*runtime);
    assert(!std::filesystem::exists(path) && !holder->canonicalOwner());
    assert(runtime->global().getProperty(*runtime, "startup").isNull());
    assert(runtime->global().getProperty(*runtime, "failure").isString());
    OrotSetCanonicalStartupProtected(true);
    // Stand in for a process exit immediately after reserving the main file.
    std::ofstream{path};
    const auto original = folder / "interrupted-main";
    std::filesystem::create_hard_link(path, original);
    const auto sidecar = path.string() + "-journal";
    std::ofstream{sidecar};
    refusedProtectionPath = sidecar;
    evaluate(*runtime, R"JS(
      const resume = () => __orotOpenReadyDatabase().then(
        offer => startup = offer, error => failure = error);
      failure = null;
      resume();
    )JS");
    executor->drain(*runtime);
    assert(runtime->global().getProperty(*runtime, "failure").isString());
    assert(runtime->global().getProperty(*runtime, "startup").isNull());
    assert(!holder->canonicalOwner() && markerUpdates == 0);
    assert(std::filesystem::equivalent(path, original));
    refusedProtectionPath.clear();
    evaluate(*runtime, "failure = null; resume();");
    executor->drain(*runtime);
    assert(runtime->global().getProperty(*runtime, "failure").isNull());
    assert(runtime->global().getProperty(*runtime, "startup").isObject());
    assert(std::filesystem::is_regular_file(path) && !holder->canonicalOwner());
    assert(protectedFiles.contains(sidecar));
    prepareSchema(*runtime);
    failMarkerUpdate = true;
    evaluate(*runtime, R"JS(
      var firstPublication = startup.publish();
      var earlyRelease = startup.releaseAfterClose();
      startup.raw.close();
      var released = startup.releaseAfterClose();
    )JS");
    assert(!runtime->global().getProperty(*runtime, "firstPublication").getBool());
    assert(!runtime->global().getProperty(*runtime, "earlyRelease").getBool());
    assert(runtime->global().getProperty(*runtime, "released").getBool());
    assert(!holder->canonicalOwner() && [fixtureMarker isEqualToString:@"pending"]);
    assert(markerUpdates == 1 && std::filesystem::equivalent(path, original));
    failMarkerUpdate = false;
    evaluate(*runtime, "failure = null; startup = null; resume();");
    executor->drain(*runtime);
    assert(runtime->global().getProperty(*runtime, "failure").isNull());
    evaluate(*runtime,
             "startup.raw._selectOwnedTransactions(); var published = startup.publish();");
    assert(markerUpdates == 2 && [fixtureMarker isEqualToString:@"ready"]);
    assert(runtime->global().getProperty(*runtime, "published").getBool());
    const auto canonical = holder->canonicalOwner();
    assert(canonical && canonical->isOpen());
    int retirementNotices = 0;
    const auto observation = canonical->observeRetirement([&] { ++retirementNotices; });
    assert(observation && retirementNotices == 0);
    evaluate(*runtime, "startup.raw.close();");
    assert(retirementNotices == 1 && !canonical->isOpen());
    assert(!canonical->observeRetirement([] { assert(false); }));
    holder->retire();
    assert(retirementNotices == 1);
    executor->drain(*runtime);
    OrotSetCanonicalStartupProtected(false);
}
#include "markerlessCanonicalStartupCases.h"
} // namespace

int main(int argc, char **argv) {
    assert(argc == 2);
    @autoreleasepool {
        const auto folder = std::filesystem::path(argv[1]);
        const auto canonical = folder / "orot-secure.db";
        const auto saved = folder / "saved-original.db";
        auto runtime = facebook::jsc::makeJSCRuntime();
        auto executor = std::make_shared<Executor>();
        auto generation = opsqlite::install(*runtime, executor, folder.c_str(), "");
        evaluate(*runtime, R"JS(
          const seed = __OPSQLiteProxy.open({name: 'orot-secure.db', encryptionKey: 'a'.repeat(64)});
          seed.executeSync('CREATE TABLE seed(value INTEGER)');
          seed.executeSync('INSERT INTO seed VALUES(256)');
          seed.close();
          var startup = null;
          var openError = null;
          const open = () => __orotOpenReadyDatabase().then(
            offer => startup = offer, error => openError = error);
        )JS");

        // Simulate the file disappearing between a successful preflight and
        // the queued native executor. Restoring the original file happens
        // only after the attempt rejects and the failed handle closes.
        const auto holder = std::make_shared<opsqlite::OrotLocalRuntimeHolder>(
            *runtime, executor, generation, folder.string());
        OrotSetCanonicalStartupProtected(true);
        OrotInstallCanonicalDatabaseFactory(*runtime, holder);
        assert(std::filesystem::is_regular_file(canonical));
        evaluate(*runtime, "open();");
        assert(executor->queued.size() == 1);
        std::filesystem::rename(canonical, saved);
        failure.runtime = runtime.get();
        executor->drain(*runtime);
        assert(failure.partialHandle && failure.physicallyClosed);
        failure.runtime = nullptr;
        assert(runtime->global().getProperty(*runtime, "startup").isNull());
        assert(runtime->global()
                   .getProperty(*runtime, "openError")
                   .getString(*runtime)
                   .utf8(*runtime) == "Canonical database open failed");
        assert(executor->queued.empty());
        assert(!std::filesystem::exists(canonical) && !holder->canonicalOwner());

        // Keep the original holder, runtime, factory closure and protection
        // generation. Resetting the app would hide a stranded reservation.
        std::filesystem::rename(saved, canonical);
        evaluate(*runtime, "openError = null; open();");
        assert(executor->queued.size() == 1);
        executor->drain(*runtime);
        assert(runtime->global().getProperty(*runtime, "openError").isNull());
        assert(runtime->global().getProperty(*runtime, "startup").isObject());
        prepareSchema(*runtime);
        evaluate(*runtime, "var published = startup.publish();");
        assert(runtime->global().getProperty(*runtime, "published").getBool());
        auto ready = holder->canonicalOwner();
        assert(ready && ready->withProtectedReadFence([](sqlite3 *database) {
            sqlite3_stmt *read = nullptr;
            assert(sqlite3_prepare_v2(database, "SELECT value FROM seed", -1, &read, nullptr) ==
                   SQLITE_OK);
            const bool original =
                sqlite3_step(read) == SQLITE_ROW && sqlite3_column_int(read, 0) == 256;
            assert(sqlite3_finalize(read) == SQLITE_OK);
            return original;
        }));
        int runtimeNotices = 0;
        const auto observation = ready->observeRetirement([&] { ++runtimeNotices; });
        assert(observation && runtimeNotices == 0);
        holder->retire();
        assert(runtimeNotices == 1 && !ready->isOpen());
        assert(!ready->withProtectedReadFence([](sqlite3 *) { assert(false); return true; }));
        evaluate(*runtime, "startup.raw.close();");
        assert(runtimeNotices == 1);
        executor->drain(*runtime);
        OrotSetCanonicalStartupProtected(false);
    }
    @autoreleasepool {
        verifyMarkerless(std::filesystem::path(argv[1]));
    }
    @autoreleasepool {
        verifyFirstInstall(std::filesystem::path(argv[1]) / "first-install");
    }
    std::cout << "PASS: pending protection and marker write failures preserve the original file "
                 "and retry on the same JSC owner\n";
    std::cout << "PASS: SQLCipher error handle closed before reservation release; original "
                 "database reopened and published on the same JSC owner\n";
}
