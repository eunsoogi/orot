#define __STDC_WANT_LIB_EXT1__ 1
#include <string.h>

#import <Foundation/Foundation.h>
#import <Security/Security.h>
#include "CanonicalDatabaseFactory.h"
#include "CanonicalStorage/OfficialCanonicalFactory.h"
#include "CanonicalStorage/OfficialCanonicalAdmission.h"
#include "CanonicalStorage/SqliteOpen.hpp"
#include "JSCRuntime.h"
#include <filesystem>
#include <iostream>
#include "../native-cache/canonicalStartupHostFixture.h"

static void firstInstallAndRetry(const fs::path &root) {
    auto folder = root / "pending-retry";
    assert(fs::create_directory(folder));
    auto path = folder / "orot-secure.db";
    StartupHost host(folder);
    fixtureMarker = @"pending";
    host.open(true);
    OrotSetCanonicalStartupProtected(false);
    host.drain();
    assert(!fs::exists(path) && host.property("error").isString());
    OrotSetCanonicalStartupProtected(true);
    std::ofstream{path};
    auto journal = path.string() + "-journal";
    std::ofstream{journal};
    auto original = folder / "original-link";
    fs::create_hard_link(path, original);
    refusedProtectionPath = journal;
    host.js("error=null");
    host.open();
    host.drain();
    assert(host.property("error").isString() && host.property("startup").isNull());
    assert(fs::equivalent(path, original));
    refusedProtectionPath.clear();
    host.js("error=null");
    host.open();
    host.drain();
    assert(host.property("error").isNull() && host.property("startup").isObject());
    prepareSchema(*host.runtime);
    host.js(R"JS(
      startup.raw.executeSync("CREATE TABLE settings_inference_grants(activation_id TEXT PRIMARY KEY,slot TEXT,domain TEXT,state TEXT,grant_json TEXT)");
      startup.raw.executeSync("CREATE UNIQUE INDEX settings_inference_active_slot ON settings_inference_grants(slot,domain) WHERE state='active'");
      startup.raw.executeSync("CREATE TABLE settings_joint_activation_receipts(activation_id TEXT PRIMARY KEY NOT NULL)");
    )JS");
    failMarkerUpdate = true;
    auto updates = markerUpdates;
    host.js("var published=startup.publish();var earlyRelease=startup.releaseAfterClose();");
    assert(!host.property("published").getBool() && !host.property("earlyRelease").getBool());
    host.close();
    host.js("var released=startup.releaseAfterClose();");
    assert(host.property("released").getBool() && markerUpdates == updates + 1);
    assert([fixtureMarker isEqualToString:@"pending"] && fs::equivalent(path, original));
    failMarkerUpdate = false;
    host.js("error=null;done=false;startup=null");
    host.open();
    host.drain();
    assert(host.property("startup").isObject() && host.property("error").isNull());
    host.js("var published=startup.publish()");
    assert(host.property("published").getBool() && host.holder->canonicalOwner());
    assert([fixtureMarker isEqualToString:@"ready"] && markerUpdates == updates + 2);
    host.close();
    std::cout << "PASS stock pending protection, marker failure and same-owner retry" << std::endl;
}

static void missingFileRetry(const fs::path &root) {
    auto folder = root / "same-owner-retry";
    assert(fs::create_directory(folder));
    auto path = folder / "orot-secure.db", saved = folder / "saved.db";
    seed(path, "eligible");
    StartupHost host(folder);
    fixtureMarker = @"ready";
    host.open();
    fs::rename(path, saved);
    host.drain();
    assert(host.property("startup").isNull() && host.property("error").isString());
    assert(!fs::exists(path) && !host.holder->canonicalOwner());
    fs::rename(saved, path);
    host.js("error=null");
    host.open();
    host.drain();
    assert(host.property("error").isNull() && host.property("startup").isObject());
    host.js("var published=startup.publish()");
    assert(host.property("published").getBool());
    auto owner = host.holder->canonicalOwner();
    assert(owner && owner->withProtectedReadFence([](sqlite3 *db) {
        sqlite3_stmt *stmt = nullptr;
        assert(sqlite3_prepare_v2(db, "SELECT value FROM seed", -1, &stmt, nullptr) == SQLITE_OK);
        bool matched = sqlite3_step(stmt) == SQLITE_ROW && sqlite3_column_int(stmt, 0) == 256;
        assert(sqlite3_finalize(stmt) == SQLITE_OK);
        return matched;
    }));
    host.close();
    std::cout << "PASS stock missing-file same-owner retry" << std::endl;
}

static void cleanupRetry(const fs::path &root, bool prepareFails) {
    auto folder = root / (prepareFails ? "scratch-prepare-refusal" : "scratch-close-refusal");
    assert(fs::create_directory(folder));
    auto path = folder / "orot-secure.db";
    seed(path, "eligible");
    auto sentinel = folder / "unrelated";
    std::ofstream(sentinel) << "keep";
    NSData *original = [NSData dataWithContentsOfFile:@(path.c_str())];
    fixtureMarker = @"ready";
    StartupHost host(folder);
    failScratchPreparation = prepareFails;
    refuseScratchRemoval = true;
    host.open();
    host.drain();
    auto exact = lastScratchFolder;
    assert(!exact.empty() && fs::exists(exact));
    assert(host.property("startup").isNull() && host.property("error").isString());
    auto attempts = scratchRemovalAttempts;
    host.js("var refused=false;try{__orotOpenReadyDatabase()}catch(e){refused=true}");
    assert(host.property("refused").getBool() && scratchRemovalAttempts == attempts + 1);
    assert(fs::exists(exact) &&
           [original isEqualToData:[NSData dataWithContentsOfFile:@(path.c_str())]]);
    failScratchPreparation = false;
    refuseScratchRemoval = false;
    host.js("error=null");
    host.open();
    host.drain();
    assert(!fs::exists(exact));
    assert(!fs::exists(lastScratchFolder));
    assert(std::ifstream(sentinel).get() == 'k');
    assert(host.property("startup").isObject() && host.property("error").isNull());
    host.js("var published=startup.publish()");
    assert(host.property("published").getBool());
    host.close();
    std::cout << "PASS stock exact scratch cleanup refusal/retry "
              << (prepareFails ? "before copy" : "after close") << std::endl;
}

int main(int argc, char **argv) {
    assert(argc == 2);
    @autoreleasepool {
        const fs::path root(argv[1]);
        for (const std::string scenario : {"eligible",
                                           "old-schema",
                                           "missing-settings",
                                           "wrong-key",
                                           "replace-key",
                                           "replace-file",
                                           "revoke",
                                           "revoke-after-offer",
                                           "in-flight",
                                           "closed-wal",
                                           "empty",
                                           "revoke-at-publication",
                                           "late-journal",
                                           "late-wal",
                                           "wrong-key-late-journal",
                                           "wrong-key-late-wal",
                                           "wrong-key-closed-wal",
                                           "invalid-existing-shm",
                                           "eligible-v21",
                                           "eligible-v22",
                                           "incomplete-v22",
                                           "eligible-v23",
                                           "newer-v24"}) {
            auto folder = root / scenario;
            assert(fs::create_directory(folder));
            auto path = folder / "orot-secure.db";
            seed(path, scenario);
            StartupHost host(folder);
            fixtureMarker = nil;
            fixtureKey = scenario.starts_with("wrong-key") ? 'b' : 'a';
            NSData *original = [NSData dataWithContentsOfFile:@(path.c_str())];
            assert(original);
            int updates = markerUpdates;
            // The original owner now sees actual late sidecars at queued
            // admission, not a private pager-open count or private VFS hook.
            if (scenario == "invalid-existing-shm")
                std::ofstream(path.string() + "-shm", std::ios::binary).put(1);
            host.open();
            if (scenario.ends_with("late-journal"))
                std::ofstream(path.string() + "-journal", std::ios::binary).put(1);
            if (scenario.ends_with("late-wal"))
                std::ofstream(path.string() + "-wal", std::ios::binary).put(1);
            if (scenario == "revoke") {
                OrotSetCanonicalStartupProtected(false);
                OrotSetCanonicalStartupProtected(true);
            }
            if (scenario == "in-flight") {
                host.js("var "
                        "duplicateRejected=false;try{__orotOpenReadyDatabase()}catch(e){"
                        "duplicateRejected=true}");
                assert(host.property("duplicateRejected").getBool());
            }
            host.drain();
            bool wrong = scenario.starts_with("wrong-key") || scenario == "revoke";
            if (wrong) {
                assert(host.property("startup").isNull() && host.property("error").isString());
                assert([original isEqualToData:[NSData dataWithContentsOfFile:@(path.c_str())]]);
            } else if (host.property("startup").isObject()) {
                if (scenario == "replace-key")
                    fixtureKey = 'b';
                if (scenario == "replace-file") {
                    fs::rename(path, folder / "prior.db");
                    fs::copy_file(folder / "prior.db", path);
                }
                if (scenario == "revoke-after-offer") {
                    OrotSetCanonicalStartupProtected(false);
                    OrotSetCanonicalStartupProtected(true);
                }
                revokeAtPublication = scenario == "revoke-at-publication";
                host.js("var published=startup.publish()");
                bool eligible = scenario == "eligible" || scenario == "closed-wal" ||
                                scenario == "in-flight" || scenario == "eligible-v21" ||
                                scenario == "eligible-v22" || scenario == "eligible-v23" ||
                                scenario == "late-journal" || scenario == "late-wal" ||
                                scenario == "invalid-existing-shm";
                assert(host.property("published").getBool() == eligible);
                assert(static_cast<bool>(host.holder->canonicalOwner()) == eligible);
                if (eligible) {
                    auto owner = host.holder->canonicalOwner();
                    OrotSetCanonicalStartupProtected(false);
                    assert(!owner->withProtectedReadFence([](sqlite3 *) {
                        assert(false);
                        return true;
                    }));
                    OrotSetCanonicalStartupProtected(true);
                    assert(owner->withProtectedReadFence([](sqlite3 *) { return true; }));
                }
                host.close();
            } else {
                assert((scenario == "invalid-existing-shm" || scenario == "late-journal" ||
                        scenario == "late-wal") &&
                       host.property("error").isString());
                assert([original isEqualToData:[NSData dataWithContentsOfFile:@(path.c_str())]]);
            }
            assert(!fixtureMarker && markerUpdates == updates);
            fixtureMarker = @"ready";
            fixtureKey = 'a';
            std::cout << "PASS stock startup " << scenario << std::endl;
        }
        firstInstallAndRetry(root);
        missingFileRetry(root);
        cleanupRetry(root, false);
        cleanupRetry(root, true);
    }
}
