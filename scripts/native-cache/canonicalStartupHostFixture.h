#pragma once
#import <Foundation/Foundation.h>
#import <Security/Security.h>
#include "jsi/jsi.h"
#include <ReactCommon/CallInvoker.h>
#include <cassert>
#include <fstream>
#include <set>
#include <SQLCipher/sqlite3.h>
#include <mutex>
#include <chrono>
#include <string>
#include <thread>
#include <utility>
#include <vector>

static NSString *fixtureMarker = @"ready";
static char fixtureKey = 'a';
static bool revokeAtPublication = false;
static bool failMarkerUpdate = false;
static int markerUpdates = 0;
static std::string refusedProtectionPath;
static std::set<std::string> protectedFiles;

static NSData *markerReference() {
    return [@"canonical-host-original-item" dataUsingEncoding:NSUTF8StringEncoding];
}

extern "C" OSStatus OrotSyntheticCopyMatching(CFDictionaryRef query, CFTypeRef *out) {
    NSDictionary *request = (__bridge NSDictionary *)query;
    NSString *account = request[(__bridge id)kSecAttrAccount];
    NSString *service = request[(__bridge id)kSecAttrService];
    const bool readsKey = [account isEqualToString:@"database"];
    assert(readsKey ? [service isEqualToString:@"com.orot.mobile.database-encryption-key.v1"]
                    : [account isEqualToString:@"state"] &&
                          [service isEqualToString:@"com.orot.mobile.database-initialization.v1"]);
    if (!readsKey && !fixtureMarker)
        return errSecItemNotFound;
    NSString *value =
        readsKey ? [@"" stringByPaddingToLength:64
                                     withString:[NSString stringWithFormat:@"%c", fixtureKey]
                                startingAtIndex:0]
                 : fixtureMarker;
    *out = CFBridgingRetain(@{
        (__bridge id)kSecAttrAccount : account,
        (__bridge id)kSecAttrService : service,
        (__bridge id)kSecAttrAccessible : (__bridge id)kSecAttrAccessibleWhenUnlockedThisDeviceOnly,
        (__bridge id)kSecValueData : [value dataUsingEncoding:NSUTF8StringEncoding],
        (__bridge id)kSecValuePersistentRef : markerReference(),
    });
    return errSecSuccess;
}

extern "C" OSStatus OrotSyntheticUpdate(CFDictionaryRef query, CFDictionaryRef update) {
    NSDictionary *match = (__bridge NSDictionary *)query;
    NSDictionary *values = (__bridge NSDictionary *)update;
    assert(match.count == 1 &&
           [match[(__bridge id)kSecValuePersistentRef] isEqual:markerReference()]);
    assert(values.count == 1 && [fixtureMarker isEqualToString:@"pending"]);
    id value = values[(__bridge id)kSecValueData];
    assert([value isEqual:[@"ready" dataUsingEncoding:NSUTF8StringEncoding]]);
    markerUpdates++;
    if (failMarkerUpdate)
        return errSecInteractionNotAllowed;
    fixtureMarker = @"ready";
    return errSecSuccess;
}

bool OrotTestEnsureComplete(const std::string &path) {
    if (path == refusedProtectionPath)
        return false;
    protectedFiles.insert(path);
    return true;
}

void OrotTestBeforeMarkerlessPublication() {
    if (!std::exchange(revokeAtPublication, false))
        return;
    std::thread revoke([] {
        OrotSetCanonicalStartupProtected(false);
        OrotSetCanonicalStartupProtected(true);
    });
    revoke.join();
}

static void prepareSchema(facebook::jsi::Runtime &runtime) {
    constexpr auto code = R"JS(
          startup.raw.selectOwnedTransactions();
          startup.raw.executeSync('CREATE TABLE source_records(id INTEGER)');
          startup.raw.executeSync('CREATE TABLE transcript_segments(id INTEGER)');
          startup.raw.executeSync('CREATE TABLE visit_question_periods(id INTEGER)');
          startup.raw.executeSync('CREATE TABLE symptom_summary_runs(id INTEGER)');
          startup.raw.executeSync('CREATE INDEX visit_question_period_scope ON visit_question_periods(id)');
          startup.raw.executeSync('CREATE INDEX symptom_summary_order ON symptom_summary_runs(id)');
          startup.raw.executeSync('CREATE INDEX transcript_segments_local_query_idx ON transcript_segments(id)');
          startup.raw.executeSync('CREATE TRIGGER evidence_spans_require_source_insert AFTER INSERT ON source_records BEGIN SELECT 1; END');
          startup.raw.executeSync('PRAGMA user_version = 20');
        )JS";
    runtime.evaluateJavaScript(std::make_shared<facebook::jsi::StringBuffer>(code),
                               "canonical-schema");
}

namespace {
void evaluate(facebook::jsi::Runtime &runtime, const char *code) {
    runtime.evaluateJavaScript(std::make_shared<facebook::jsi::StringBuffer>(code),
                               "canonical-open-retry");
}

struct Executor : facebook::react::CallInvoker {
    std::mutex mutex;
    std::vector<facebook::react::CallFunc> queued;

    void invokeAsync(facebook::react::CallFunc &&task) noexcept override {
        std::lock_guard lock(mutex);
        queued.push_back(std::move(task));
    }

    void invokeSync(facebook::react::CallFunc &&) override {
        assert(false && "Unexpected synchronous dispatch");
    }

    void drain(facebook::jsi::Runtime &runtime) {
        decltype(queued) pending;
        { std::lock_guard lock(mutex); pending.swap(queued); }
        for (auto &task : pending)
            task(runtime);
        runtime.drainMicrotasks();
    }
};
} // namespace

using namespace orot::storage;
namespace jsi = facebook::jsi;
namespace fs = std::filesystem;

// Synthetic host scratch. Shipping Swift uses ProtectedFileDirectory and its
// native protection property; the host has no iOS Data Protection claim.
static bool failScratchPreparation=false;
static bool refuseScratchRemoval=false;
static std::string lastScratchFolder;
static int scratchRemovalAttempts=0;
@implementation OrotCanonicalRecoveryScratch {
    NSString *_folder;
    BOOL _readyForCopy;
}
+ (instancetype)prepare {
    auto value = [[self alloc] init];
    value->_folder = [NSTemporaryDirectory() stringByAppendingPathComponent:NSUUID.UUID.UUIDString];
    if (![[NSFileManager defaultManager] createDirectoryAtPath:value->_folder
                                   withIntermediateDirectories:NO attributes:@{NSFilePosixPermissions:@0700}
                                                          error:nullptr]) return nil;
    value->_readyForCopy=!failScratchPreparation;
    lastScratchFolder=value->_folder.fileSystemRepresentation;
    return value;
}
- (NSString *)databasePath { return [_folder stringByAppendingPathComponent:@"copy.db"]; }
- (BOOL)readyForCopy { return _readyForCopy; }
- (BOOL)protectCopiedFiles { return YES; }
- (BOOL)removeAfterClose {
    ++scratchRemovalAttempts;
    if(refuseScratchRemoval) return NO;
    return [[NSFileManager defaultManager] removeItemAtPath:_folder error:nullptr];
}
@end

static const std::string key(64, 'a');
static void sql(sqlite3 *db, const std::string &query) {
    assert(sqlite3_exec(db, query.c_str(), nullptr, nullptr, nullptr) == SQLITE_OK);
}
static void settings(sqlite3 *db) {
    sql(db, "CREATE TABLE settings_inference_grants(activation_id TEXT PRIMARY KEY, slot TEXT, domain TEXT, state TEXT, grant_json TEXT)");
    sql(db, "CREATE UNIQUE INDEX settings_inference_active_slot ON settings_inference_grants(slot,domain) WHERE state='active'");
    sql(db, "CREATE TABLE settings_joint_activation_receipts(activation_id TEXT PRIMARY KEY NOT NULL)");
}
static void core(sqlite3 *db) {
    sql(db, "CREATE TABLE source_records(id INTEGER)");
    sql(db, "CREATE TABLE transcript_segments(id INTEGER)");
    sql(db, "CREATE TABLE visit_question_periods(id INTEGER)");
    sql(db, "CREATE TABLE symptom_summary_runs(id INTEGER)");
    sql(db, "CREATE INDEX visit_question_period_scope ON visit_question_periods(id)");
    sql(db, "CREATE INDEX symptom_summary_order ON symptom_summary_runs(id)");
    sql(db, "CREATE INDEX transcript_segments_local_query_idx ON transcript_segments(id)");
    sql(db, "CREATE TRIGGER evidence_spans_require_source_insert AFTER INSERT ON source_records BEGIN SELECT 1; END");
    sql(db, "PRAGMA user_version=20");
}
struct StartupHost {
    std::unique_ptr<jsi::Runtime> runtime = facebook::jsc::makeJSCRuntime();
    std::shared_ptr<Executor> executor = std::make_shared<Executor>();
    std::shared_ptr<std::atomic<bool>> alive = std::make_shared<std::atomic<bool>>(true);
    std::shared_ptr<CanonicalRuntimeHolder> holder;
    explicit StartupHost(const fs::path &folder) {
        holder = std::make_shared<CanonicalRuntimeHolder>(*runtime, executor, alive, folder.string(),
            [] { return true; }, [](std::function<void()> enter) { enter(); return true; }, [] {});
        OrotSetCanonicalStartupProtected(true);
        OrotInstallOfficialCanonicalDatabaseFactory(*runtime, holder);
        evaluate(*runtime,"var startup=null,error=null,done=false;");
    }
    ~StartupHost() { holder->retire(); executor->drain(*runtime); OrotSetCanonicalStartupProtected(false); }
    void js(const char *code) { evaluate(*runtime,code); }
    jsi::Value property(const char *name) { return runtime->global().getProperty(*runtime,name); }
    void open(bool first=false) {
        js(first ? "__orotOpenPendingDatabase().then(v=>startup=v,e=>error=e)" :
                   "__orotOpenReadyDatabase().then(v=>startup=v,e=>error=e)");
    }
    void drain() { executor->drain(*runtime); }
    void close() {
        js("startup.raw.closeOwnedPhysical().then(()=>done=true,e=>error=e);");
        auto end=std::chrono::steady_clock::now()+std::chrono::seconds(5);
        while (!property("done").getBool() && std::chrono::steady_clock::now()<end) {
            drain(); std::this_thread::sleep_for(std::chrono::milliseconds(2));
        }
        assert(property("done").getBool());
    }
};

static void seed(const fs::path &path, const std::string &scenario) {
    auto opened=openEncrypted(path.string(),OpenMode::CreateAuthorized,key);
    assert(opened.usable());
    sqlite3 *db=opened.handle;
    sql(db,"CREATE TABLE seed(value INTEGER)"); sql(db,"INSERT INTO seed VALUES(256)");
    if (scenario=="empty") { sql(db,"DROP TABLE seed"); sql(db,"VACUUM"); }
    else if(scenario!="old-schema") core(db);
    if(scenario!="empty" && scenario!="missing-settings") settings(db);
    if(scenario.ends_with("-v21")||scenario.ends_with("-v22")||scenario.ends_with("-v23")||scenario.ends_with("-v24")) {
        sql(db,"CREATE TABLE visit_preparations(id INTEGER)"); sql(db,"PRAGMA user_version=21");
    }
    if(scenario=="eligible-v22"||scenario.ends_with("-v23")||scenario.ends_with("-v24"))
        for(auto table:{"meal_entries","meal_photos","meal_photo_exclusions","custom_foods"}) sql(db,std::string("CREATE TABLE ")+table+"(id INTEGER)");
    if(scenario.ends_with("-v22")) sql(db,"PRAGMA user_version=22");
    if(scenario.ends_with("-v23")) sql(db,"PRAGMA user_version=23");
    if(scenario.ends_with("-v24")) sql(db,"PRAGMA user_version=24");
    if(scenario.ends_with("closed-wal")) sql(db,"PRAGMA journal_mode=WAL");
    assert(orot::closePhysical(db)==SQLITE_OK);
}
