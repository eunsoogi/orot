#import <Foundation/Foundation.h>
#import <Security/Security.h>

#include "CanonicalDatabaseFactory.h"
#include "JSCRuntime.h"
#include "OPSqlite.hpp"
#include "OrotCanonicalLocalOpen.hpp"
#include <cassert>
#include <filesystem>
#include <iostream>
#include <sqlite3.h>
#include <utility>
#include <vector>

namespace jsi = facebook::jsi;
namespace react = facebook::react;

extern void
OrotInstallCanonicalDatabaseFactory(jsi::Runtime &,
                                    const std::shared_ptr<opsqlite::OrotLocalRuntimeHolder> &);

static NSString *fixtureMarker = @"ready";

extern "C" OSStatus OrotSyntheticCopyMatching(CFDictionaryRef query, CFTypeRef *out) {
    NSDictionary *request = (__bridge NSDictionary *)query;
    NSString *account = request[(__bridge id)kSecAttrAccount];
    NSString *service = request[(__bridge id)kSecAttrService];
    const bool readsKey = [account isEqualToString:@"database"];
    assert(readsKey ? [service isEqualToString:@"com.orot.mobile.database-encryption-key.v1"]
                    : [account isEqualToString:@"state"] &&
                          [service isEqualToString:@"com.orot.mobile.database-initialization.v1"]);
    NSString *value = readsKey ? [@"" stringByPaddingToLength:64 withString:@"a" startingAtIndex:0]
                               : fixtureMarker;
    *out = CFBridgingRetain(@{
        (__bridge id)kSecAttrAccount : account,
        (__bridge id)kSecAttrService : service,
        (__bridge id)kSecAttrAccessible : (__bridge id)kSecAttrAccessibleWhenUnlockedThisDeviceOnly,
        (__bridge id)kSecValueData : [value dataUsingEncoding:NSUTF8StringEncoding],
    });
    return errSecSuccess;
}

namespace {
void evaluate(jsi::Runtime &runtime, const char *code) {
    runtime.evaluateJavaScript(std::make_shared<jsi::StringBuffer>(code), "canonical-open-retry");
}

struct Executor : react::CallInvoker {
    std::vector<react::CallFunc> queued;

    void invokeAsync(react::CallFunc &&task) noexcept override {
        queued.push_back(std::move(task));
    }

    void invokeSync(react::CallFunc &&) override {
        assert(false && "Unexpected synchronous dispatch");
    }

    void drain(jsi::Runtime &runtime) {
        auto pending = std::exchange(queued, {});
        for (auto &task : pending)
            task(runtime);
        runtime.drainMicrotasks();
    }
};

struct FailedOpen {
    jsi::Runtime *runtime = nullptr;
    sqlite3 *partialHandle = nullptr;
    bool physicallyClosed = false;
} failure;
} // namespace

// The runner wraps only the installed bridge translation unit. SQLite still
// performs both calls, including allocating the error handle for CANTOPEN.
extern "C" int OrotObserveOpen(const char *path, sqlite3 **handle, int flags, const char *vfs) {
    const int status = sqlite3_open_v2(path, handle, flags, vfs);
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
void prepareSchema(jsi::Runtime &runtime) {
    evaluate(runtime, R"JS(
          startup.raw._selectOwnedTransactions();
          startup.raw.executeSync('CREATE TABLE source_records(id INTEGER)');
          startup.raw.executeSync('CREATE TABLE transcript_segments(id INTEGER)');
          startup.raw.executeSync('CREATE TABLE visit_question_periods(id INTEGER)');
          startup.raw.executeSync('CREATE TABLE symptom_summary_runs(id INTEGER)');
          startup.raw.executeSync('CREATE INDEX visit_question_period_scope ON visit_question_periods(id)');
          startup.raw.executeSync('CREATE INDEX symptom_summary_order ON symptom_summary_runs(id)');
          startup.raw.executeSync('CREATE INDEX transcript_segments_local_query_idx ON transcript_segments(id)');
          startup.raw.executeSync('CREATE TRIGGER evidence_spans_require_source_insert AFTER INSERT ON source_records BEGIN SELECT 1; END');
          startup.raw.executeSync('PRAGMA user_version = 20');
        )JS");
}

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
    evaluate(*runtime, "failure = null; create();");
    executor->drain(*runtime);
    assert(runtime->global().getProperty(*runtime, "failure").isNull());
    assert(runtime->global().getProperty(*runtime, "startup").isObject());
    assert(std::filesystem::is_regular_file(path) && !holder->canonicalOwner());
    prepareSchema(*runtime);
    fixtureMarker = @"ready";
    evaluate(*runtime, "var published = startup.publish();");
    assert(runtime->global().getProperty(*runtime, "published").getBool());
    const auto canonical = holder->canonicalOwner();
    assert(canonical && canonical->isOpen());
    evaluate(*runtime, "startup.raw.close();");
    executor->drain(*runtime);
    OrotSetCanonicalStartupProtected(false);
}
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
        evaluate(*runtime, "startup.raw.close();");
        executor->drain(*runtime);
        OrotSetCanonicalStartupProtected(false);
    }
    @autoreleasepool {
        verifyFirstInstall(std::filesystem::path(argv[1]) / "first-install");
    }
    std::cout << "PASS: fresh startup rejects lock and publishes the first database on the "
                 "original runtime\n";
    std::cout << "PASS: SQLCipher error handle closed before reservation release; original "
                 "database reopened and published on the same JSC owner\n";
}
