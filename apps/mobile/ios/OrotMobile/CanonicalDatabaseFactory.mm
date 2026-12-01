#define __STDC_WANT_LIB_EXT1__ 1
#import "CanonicalDatabaseFactory.h"
#import <LocalAuthentication/LocalAuthentication.h>
#import <Security/Security.h>
// The app links the pinned SQLCipher pod. Its private declaration uses the pod build flag.
#ifndef OP_SQLITE_USE_SQLCIPHER
#define OP_SQLITE_USE_SQLCIPHER 1
#endif
#include "../../node_modules/@op-engineering/op-sqlite/cpp/OrotCanonicalLocalOpen.hpp"
#include <sqlite3.h>
#include <string.h>

using namespace facebook;

namespace {
// Main actor lifecycle writes this word. A lock or scene loss permanently
// invalidates the receipt held by an in-flight credential or open operation.
std::atomic<uint64_t> protectionEpoch{0};

struct KeychainItem {
    OSStatus status;
    NSDictionary *attributes;
};

KeychainItem readItem(NSString *service, NSString *account) {
    LAContext *context = [[LAContext alloc] init];
    context.interactionNotAllowed = YES;
    NSDictionary *query = @{
        (__bridge id)kSecClass : (__bridge id)kSecClassGenericPassword,
        (__bridge id)kSecAttrService : service,
        (__bridge id)kSecAttrAccount : account,
        (__bridge id)kSecAttrSynchronizable : @NO,
        (__bridge id)kSecReturnAttributes : @YES,
        (__bridge id)kSecReturnData : @YES,
        (__bridge id)kSecUseAuthenticationContext : context,
        (__bridge id)kSecMatchLimit : (__bridge id)kSecMatchLimitOne,
    };
    CFTypeRef raw = nullptr;
    OSStatus status = SecItemCopyMatching((__bridge CFDictionaryRef)query, &raw);
    id value = CFBridgingRelease(raw);
    if (status != errSecSuccess)
        return {status, nil};
    if (![value isKindOfClass:NSDictionary.class] ||
        ![value[(__bridge id)kSecAttrAccount] isEqual:account] ||
        ![value[(__bridge id)kSecAttrService] isEqual:service])
        return {errSecDecode, nil};
    return {status, value};
}

std::optional<std::string> existingReadyKey() {
    auto marker = readItem(@"com.orot.mobile.database-initialization.v1", @"state");
    if (marker.status == errSecItemNotFound)
        return std::nullopt;
    id data = marker.attributes[(__bridge id)kSecValueData];
    if (marker.status != errSecSuccess ||
        ![marker.attributes[(__bridge id)kSecAttrAccessible]
            isEqual:(__bridge id)kSecAttrAccessibleWhenUnlockedThisDeviceOnly])
        throw std::runtime_error("Canonical database marker unavailable");
    if ([data isEqual:[@"pending" dataUsingEncoding:NSUTF8StringEncoding]])
        return std::nullopt;
    if (![data isEqual:[@"ready" dataUsingEncoding:NSUTF8StringEncoding]])
        throw std::runtime_error("Canonical database marker invalid");

    auto key = readItem(@"com.orot.mobile.database-encryption-key.v1", @"database");
    id accessibility = key.attributes[(__bridge id)kSecAttrAccessible];
    id bytes = key.attributes[(__bridge id)kSecValueData];
    if (key.status != errSecSuccess ||
        (![accessibility isEqual:(__bridge id)kSecAttrAccessibleWhenUnlocked] &&
         ![accessibility isEqual:(__bridge id)kSecAttrAccessibleWhenUnlockedThisDeviceOnly]) ||
        ![bytes isKindOfClass:NSData.class] || [bytes length] != 64)
        throw std::runtime_error("Canonical database key unavailable");
    return std::string(static_cast<const char *>(((NSData *)bytes).bytes), 64);
}

bool readTrue(sqlite3 *handle, const char *query) {
    sqlite3_stmt *statement = nullptr;
    const int prepared = sqlite3_prepare_v2(handle, query, -1, &statement, nullptr);
    const bool valid = prepared == SQLITE_OK && sqlite3_step(statement) == SQLITE_ROW &&
                       sqlite3_column_int(statement, 0) == 1 &&
                       sqlite3_step(statement) == SQLITE_DONE;
    sqlite3_finalize(statement);
    return valid;
}

bool verifyCommittedSetup(sqlite3 *handle) {
    // Bootstrap proof is about the actual committed schema on this handle.
    // A source checkpoint index is required only when its table was initialized.
    return readTrue(
        handle, "SELECT (SELECT user_version FROM pragma_user_version) >= 20 AND "
                "(SELECT count(*) FROM main.sqlite_schema WHERE "
                "(type='table' AND name IN ('source_records','transcript_segments',"
                "'visit_question_periods','symptom_summary_runs')) OR "
                "(type='index' AND name IN ('visit_question_period_scope','symptom_summary_order',"
                "'transcript_segments_local_query_idx')) OR "
                "(type='trigger' AND name='evidence_spans_require_source_insert')) = 8 AND "
                "(NOT EXISTS(SELECT 1 FROM main.sqlite_schema WHERE type='table' AND "
                "name='langgraph_checkpoint_sources') OR "
                "(SELECT count(*) FROM main.sqlite_schema WHERE type='index' AND "
                "name IN ('langgraph_checkpoint_sources_source_record_idx',"
                "'healthkit_sync_checkpoints_encounter_source_idx')) = 2)");
}

// Key bytes stay native and are cleared even if runtime retirement drops the
// queued invoker callback before the database has opened.
struct StartupCredential {
    explicit StartupCredential(std::string key) : bytes(std::move(key)) {}
    ~StartupCredential() { clear(); }

    void clear() {
        if (!bytes.empty())
            memset_s(bytes.data(), bytes.size(), 0, bytes.size());
        bytes.clear();
    }

    std::string bytes;
};

struct Pending {
    opsqlite::PendingCanonicalLocalTransfer transfer;
    opsqlite::ProtectionCheck protectedNow;
};

struct AppCanonicalRuntime {
    bool reserved = false;
    std::optional<opsqlite::CanonicalLocalOwnership> ready;
};

template <typename Callback>
jsi::Function noArgumentMethod(jsi::Runtime &runtime, const char *name, Callback callback) {
    return jsi::Function::createFromHostFunction(
        runtime, jsi::PropNameID::forAscii(runtime, name), 0,
        [callback = std::move(callback)](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *,
                                         size_t count) -> jsi::Value {
            if (count != 0)
                throw std::runtime_error("Canonical bootstrap accepts no caller-supplied options");
            return callback(rt);
        });
}

jsi::Object offer(jsi::Runtime &runtime, const std::shared_ptr<Pending> &pending,
                  const std::shared_ptr<AppCanonicalRuntime> &owner) {
    jsi::Object result(runtime);
    result.setProperty(runtime, "raw", jsi::Value(runtime, pending->transfer.facade));
    result.setProperty(runtime, "isCurrent",
                       noArgumentMethod(runtime, "isCurrent", [pending](jsi::Runtime &) {
                           return jsi::Value(pending->protectedNow());
                       }));
    result.setProperty(runtime, "publish",
                       noArgumentMethod(runtime, "publish", [pending, owner](jsi::Runtime &rt) {
                           auto verified = pending->transfer.publication->finishVerifiedOnExecutor(
                               rt, pending->transfer.facade, verifyCommittedSetup);
                           if (!verified)
                               return jsi::Value(false);
                           owner->ready.emplace(std::move(*verified));
                           return jsi::Value(true);
                       }));
    return result;
}
} // namespace

void OrotSetCanonicalStartupProtected(BOOL available) {
    const auto epoch = protectionEpoch.load();
    if (static_cast<bool>(epoch & 1) != static_cast<bool>(available))
        protectionEpoch.store(epoch + 1);
}

// Linked by the native app. The pinned driver's own install method passes its
// already-bound runtime holder. No registry lookup or foreign executor can
// supply a second handle after this factory consumes the native reservation.
__attribute__((used, visibility("default"))) void OrotInstallCanonicalDatabaseFactory(
    jsi::Runtime &runtime, const std::shared_ptr<opsqlite::OrotLocalRuntimeHolder> &holder) {
    auto owner = std::make_shared<AppCanonicalRuntime>();
    runtime.global().setProperty(
        runtime, "__orotOpenReadyDatabase",
        noArgumentMethod(
            runtime, "__orotOpenReadyDatabase", [holder, owner](jsi::Runtime &rt) -> jsi::Value {
                if (owner->reserved)
                    throw std::runtime_error("The canonical database factory was already reserved");
                const auto epoch = protectionEpoch.load();
                if ((epoch & 1) == 0)
                    return jsi::Value::null();
                auto key = existingReadyKey();
                if (!key)
                    return jsi::Value::null();
                // A retired or rejected native attempt must never switch to the
                // generic opener on the next call, even if protection is now lost.
                owner->reserved = true;
                auto credential = std::make_shared<StartupCredential>(std::move(*key));
                auto protection = [epoch] { return protectionEpoch.load() == epoch; };
                auto promise = rt.global().getPropertyAsFunction(rt, "Promise");
                auto start = jsi::Function::createFromHostFunction(
                    rt, jsi::PropNameID::forAscii(rt, "open"), 2,
                    [holder, owner, credential,
                     protection](jsi::Runtime &current, const jsi::Value &, const jsi::Value *args,
                                 size_t count) -> jsi::Value {
                        if (count != 2)
                            throw std::runtime_error("Canonical database continuation unavailable");
                        auto resolve = std::make_shared<jsi::Function>(
                            args[0].getObject(current).getFunction(current));
                        auto reject = std::make_shared<jsi::Function>(
                            args[1].getObject(current).getFunction(current));
                        if (!holder->requestCanonicalTransfer(
                                [owner, credential, protection, resolve, reject](auto &opening) {
                                    auto &rt = opening.runtime();
                                    try {
                                        auto transfer = opsqlite::beginCanonicalLocalOnExecutor(
                                            opening, credential->bytes, protection);
                                        credential->clear();
                                        auto pending = std::make_shared<Pending>(
                                            Pending{std::move(transfer), protection});
                                        resolve->call(rt, offer(rt, pending, owner));
                                    } catch (...) {
                                        credential->clear();
                                        reject->call(rt, jsi::String::createFromAscii(
                                                             rt, "Canonical database open failed"));
                                    }
                                })) {
                            credential->clear();
                            reject->call(current,
                                         jsi::String::createFromAscii(
                                             current, "Canonical database owner unavailable"));
                        }
                        return jsi::Value::undefined();
                    });
                return promise.callAsConstructor(rt, std::move(start));
            }));
}
