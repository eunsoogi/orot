#pragma once
#import <Foundation/Foundation.h>
#import <Security/Security.h>
#include "jsi/jsi.h"
#include <ReactCommon/CallInvoker.h>
#include <cassert>
#include <fstream>
#include <set>
#include <sqlite3.h>
#include <string>
#include <thread>
#include <utility>
#include <vector>

namespace {
struct FailedOpen {
    facebook::jsi::Runtime *runtime = nullptr;
    sqlite3 *partialHandle = nullptr;
    bool physicallyClosed = false;
} failure;
int markerlessOpenCount = 0;
} // namespace

static NSString *fixtureMarker = @"ready";
static char fixtureKey = 'a';
static bool revokeAtPublication = false;
static const char *insertSidecarAtOpen = nullptr;

// The path precheck has passed. The guarded pager must leave the late sidecar
// alone, and normal startup can handle it after the guard is released.
static void maybeInsertLateSidecar(const char *path) {
    if (auto suffix = std::exchange(insertSidecarAtOpen, nullptr))
        std::ofstream(std::string(path) + suffix, std::ios::binary).put(1);
}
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
    std::vector<facebook::react::CallFunc> queued;

    void invokeAsync(facebook::react::CallFunc &&task) noexcept override {
        queued.push_back(std::move(task));
    }

    void invokeSync(facebook::react::CallFunc &&) override {
        assert(false && "Unexpected synchronous dispatch");
    }

    void drain(facebook::jsi::Runtime &runtime) {
        auto pending = std::exchange(queued, {});
        for (auto &task : pending)
            task(runtime);
        runtime.drainMicrotasks();
    }
};
} // namespace
