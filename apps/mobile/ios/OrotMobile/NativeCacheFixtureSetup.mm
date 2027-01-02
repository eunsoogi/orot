#include <TargetConditionals.h>
#if defined(OROT_TESTS) && TARGET_OS_SIMULATOR
// Only this test fixture calls sqlite3_key. Use the declaration from the pinned SQLCipher header.
#ifndef SQLITE_HAS_CODEC
#define SQLITE_HAS_CODEC 1
#endif
#include "CanonicalDatabaseFactory.h"
#include "CanonicalStartupFile.h"
#include "NativeCacheFixtureState.h"
#import <Foundation/Foundation.h>
#import <Security/Security.h>
#include <array>
#include "CanonicalStorage/OrotPhysicalClose.hpp"
#include "CanonicalStorage/SqliteOpen.hpp"

BOOL OrotCreateSelectedEncounterFixtureFile(NSString *folder, NSString *key) {
    const auto path = std::string(folder.fileSystemRepresentation) + "/orot-secure.db";
    sqlite3 *db = nullptr;
    const auto result =
        sqlite3_open_v2(path.c_str(), &db, SQLITE_OPEN_CREATE | SQLITE_OPEN_READWRITE, nullptr);
    const bool created =
        result == SQLITE_OK &&
        sqlite3_key(db, key.UTF8String, static_cast<int>(key.length)) == SQLITE_OK &&
        sqlite3_exec(db, "VACUUM", nullptr, nullptr, nullptr) == SQLITE_OK;
    if (db && orot::closePhysical(db) != SQLITE_OK)
        return NO;
    if (created) {
        try {
            // The independent ready-file fixture must establish the same
            // exact Complete metadata before normal startup consumes it.
            orot::startup::protectPendingFiles(path);
            return YES;
        } catch (...) {
            // Closed diagnostics come from the shared protection check.
        }
    } else if (result != SQLITE_OK) {
        orot::startup::traceStartup(orot::startup::StartupEvent::sqlCipherOpenFailed);
    }
    // The fixture admits an empty installation before creating this file set.
    for (const char *suffix : {"", "-wal", "-shm", "-journal"})
        [[NSFileManager defaultManager] removeItemAtPath:@((path + suffix).c_str()) error:nil];
    return NO;
}
namespace orot_test {
bool Fixture::closeOwner() {
    if (!owner)
        return true;
    owner->retire();
    __block int result = SQLITE_OK;
    if (!owner->physicallyClosed()) {
        auto exact = owner;
        dispatch_sync(queue, ^{
          result = exact->closeOnWorker();
        });
    }
    if (result != SQLITE_OK || !owner->physicallyClosed())
        return false;
    fixtureDb = nullptr;
    disposed = true;
    return true;
}
bool Fixture::cleanup() {
    if (!closeOwner())
        return false;
    if (directory.empty())
        return true;
    NSString *path = [NSString stringWithUTF8String:directory.c_str()];
    const bool removed = [[NSFileManager defaultManager] removeItemAtPath:path error:nullptr];
    const bool absent = ![[NSFileManager defaultManager] fileExistsAtPath:path];
    if (removed && absent)
        directory.clear();
    return removed && absent;
}
Fixture::~Fixture() {
    try {
        cleanup();
    } catch (...) {
    }
}
bool Fixture::verifyReopen(jsi::Runtime &) {
    require(disposed && !directory.empty() && !reopened && fixtureAlive->load(),
            "Reopen requires a new invalidated fixture");
    reopened = true;
    auto opened = orot::storage::openEncrypted(directory + "/fixture.db",
                                               orot::storage::OpenMode::Existing, key);
    if (!opened.usable())
        return false;
    bool valid = false;
    try {
        const auto result = orot::storage::execute(
            opened.handle, "SELECT count(*) AS count FROM health_observations");
        valid = std::get<double>(result.rows.at(0).at("count")) == 1;
    } catch (...) {
    }
    return orot::closePhysical(opened.handle) == SQLITE_OK && valid;
}
void seed(sqlite3 *db) {
    const char *sql =
        "CREATE TABLE health_observations(id TEXT,payload_json TEXT,effective_at TEXT,ingested_at "
        "TEXT);"
        "CREATE INDEX health_observations_period_singleton ON health_observations(id);"
        "CREATE INDEX health_observations_period_fallback ON health_observations(effective_at);"
        "CREATE TABLE source_deletion_tombstones(source_id TEXT);"
        "CREATE TABLE agent_memory_removed_sources(source_id TEXT);"
        "CREATE TABLE typed_deletion_markers(marker_table TEXT,source_id TEXT,kind TEXT);"
        "CREATE TABLE transcript_segments(id TEXT,payload_json TEXT);"
        "CREATE INDEX transcript_segments_recording_idx ON transcript_segments ("
        "json_extract(payload_json, '$.recordingSourceId'), "
        "json_extract(payload_json, '$.segmentOrdinal'), json_extract(payload_json, '$.revision'));"
        "INSERT INTO health_observations VALUES('fixture',"
        "'{\"observationKind\":\"measurement\",\"concept\":\"heart_rate\","
        "\"value\":{\"kind\":\"quantity\",\"amount\":70,\"unit\":\"bpm\"}}',"
        "'2026-10-02T00:00:00Z','2026-10-03T00:00:00Z');";
    require(sqlite3_exec(db, sql, nullptr, nullptr, nullptr) == SQLITE_OK,
            "Synthetic schema failed");
}
std::shared_ptr<Fixture>
makeFixtureState(jsi::Runtime &rt, const std::shared_ptr<facebook::react::CallInvoker> &invoker) {
    auto state = std::make_shared<Fixture>();
    state->fixtureInvoker = invoker;
    state->fixtureAlive = std::make_shared<std::atomic<bool>>(true);
    state->queue = dispatch_queue_create("com.orot.synthetic.native-owner", DISPATCH_QUEUE_SERIAL);
    require(state->fixtureInvoker != nullptr, "Live Hermes database generation required");
    NSString *directory = [NSTemporaryDirectory()
        stringByAppendingPathComponent:[@"orot-native-owner-"
                                           stringByAppendingString:NSUUID.UUID.UUIDString]];
    require([[NSFileManager defaultManager] createDirectoryAtPath:directory
                                      withIntermediateDirectories:NO
                                                       attributes:nil
                                                            error:nullptr],
            "Fixture directory failed");
    state->directory = directory.UTF8String;
    std::array<unsigned char, 32> bytes;
    require(SecRandomCopyBytes(kSecRandomDefault, bytes.size(), bytes.data()) == errSecSuccess,
            "Synthetic key generation failed");
    std::string &key = state->key;
    constexpr char digits[] = "0123456789abcdef";
    for (auto byte : bytes) {
        key += digits[byte >> 4];
        key += digits[byte & 15];
    }
    auto opened = orot::storage::openEncrypted(
        state->directory + "/fixture.db", orot::storage::OpenMode::CreateAuthorized, state->key);
    require(opened.usable(), "Actual stock SQLCipher owner required");
    auto *db = opened.handle;
    state->fixtureDb = db;
    state->owner = std::make_shared<orot::storage::CanonicalConnectionOwner>(db);
    auto executor = std::make_shared<orot::storage::CanonicalJsiExecutor>(
        rt, invoker, [alive = state->fixtureAlive] { return alive->load(); }, state->queue);
    const auto close = [owner = state->owner, queue = state->queue] {
        owner->retire();
        dispatch_async(queue, ^{
          (void)owner->closeOnWorker();
        });
    };
    auto facade =
        std::make_shared<orot::storage::CanonicalJsiFacade>(state->owner, executor, close);
    state->raw = std::make_shared<jsi::Object>(facade->bind(rt));
    sqlite3_stmt *cipher = nullptr;
    const int prepared = sqlite3_prepare_v2(db, "PRAGMA cipher_version", -1, &cipher, nullptr);
    const bool encrypted = prepared == SQLITE_OK && sqlite3_step(cipher) == SQLITE_ROW &&
                           sqlite3_column_bytes(cipher, 0) > 0;
    sqlite3_finalize(cipher);
    require(encrypted, "Actual SQLCipher engine required");
    seed(db);
    require(sqlite3_trace_v2(db, SQLITE_TRACE_STMT | SQLITE_TRACE_CLOSE, NativeCacheTrace::callback,
                             &state->trace) == SQLITE_OK,
            "Trace registration failed");
    return state;
}
} // namespace orot_test
#endif
