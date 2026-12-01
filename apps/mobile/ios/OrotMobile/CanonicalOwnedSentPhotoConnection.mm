#import "CanonicalOwnedSentPhotoConnection.h"
#import <React/RCTBridgeModule.h>

#ifndef OP_SQLITE_USE_SQLCIPHER
#define OP_SQLITE_USE_SQLCIPHER 1
#endif
#include "../../node_modules/@op-engineering/op-sqlite/cpp/sqlcipher/sqlite3.h"
#include "../../node_modules/@op-engineering/op-sqlite/cpp/OrotCanonicalLocalOpen.hpp"
#include "../../node_modules/@op-engineering/op-sqlite/ios/OrotLocalRuntimeHolder+OPSQLite.h"

@implementation OrotCanonicalOwnedSentPhotoConnection {
    std::shared_ptr<const opsqlite::CanonicalLocalOwnership> _owner;
    BOOL (^_commitGate)(BOOL (^finalize)(void));
}
- (nullable instancetype)initWithModuleRegistry:(id)registry
                                     commitGate:(BOOL (^)(BOOL (^)(void)))commitGate {
    if (!(self = [super init]) || ![registry isKindOfClass:RCTModuleRegistry.class] || !commitGate)
        return nil;
    id module = [(RCTModuleRegistry *)registry moduleForName:"OPSQLite" lazilyLoadIfNecessary:NO];
    if (![module isKindOfClass:OPSQLite.class])
        return nil;
    const auto holder = [(OPSQLite *)module orotInstalledRuntimeHolder];
    _owner = holder ? holder->canonicalOwner() : nullptr;
    _commitGate = [commitGate copy];
    return self.isOpen ? self : nil;
}

- (BOOL)isOpen {
    return _owner && _owner->isOpen();
}

- (BOOL)withPhotoRead:(BOOL (^)(sqlite3 *))read {
    if (!read || !self.isOpen)
        return NO;
    return _owner->withProtectedReadFence(
        [&](sqlite3 *db) { return _owner->isOpen() && read(db) && _owner->isOpen(); });
}

- (NSNumber *)verifiedGenerationForSession:(NSString *)session version:(int64_t)version {
    NSData *key = [session dataUsingEncoding:NSUTF8StringEncoding];
    if (!key.length || key.length > 512 || version < 0) return nil;
    __block NSNumber *value = nil;
    const BOOL verified = [self withPhotoRead:^BOOL(sqlite3 *db) {
        sqlite3_stmt *query = nullptr;
        constexpr auto sql = R"sql(
          SELECT s.generation FROM conversation_artifact_sessions s
          JOIN conversation_artifact_generation g ON g.singleton = 1 AND g.generation = s.generation
          WHERE s.id = ? AND s.version = ? AND s.hidden = 0
          AND NOT EXISTS (SELECT 1 FROM conversation_artifact_removed_sessions m WHERE m.id = s.id)
        )sql";
        if (sqlite3_prepare_v2(db, sql, -1, &query, nullptr) != SQLITE_OK) return NO;
        const bool found =
            sqlite3_bind_text(query, 1, static_cast<const char *>(key.bytes),
                              static_cast<int>(key.length), SQLITE_TRANSIENT) == SQLITE_OK &&
            sqlite3_bind_int64(query, 2, version) == SQLITE_OK &&
            sqlite3_step(query) == SQLITE_ROW && sqlite3_column_type(query, 0) == SQLITE_INTEGER;
        if (found) {
            const auto generation = sqlite3_column_int64(query, 0);
            if (generation >= 0 && sqlite3_step(query) == SQLITE_DONE) value = @(generation);
        }
        return sqlite3_finalize(query) == SQLITE_OK && value != nil;
    }];
    return verified ? value : nil;
}

- (NSString *)verifiedPhotoSendActivationForSelectionKey:(NSString *)selectionKey {
    NSData *key = [selectionKey dataUsingEncoding:NSUTF8StringEncoding];
    if (!key.length || key.length > 4096) return nil;
    __block NSString *activation = nil;
    const BOOL verified = [self withPhotoRead:^BOOL(sqlite3 *db) {
        sqlite3_stmt *query = nullptr;
        // A successful v4 send review is a prerequisite for showing local
        // retention consent. Reading it never enrolls or opens a photo.
        constexpr auto sql = R"sql(
          WITH expected AS (SELECT ? AS identity)
          SELECT r.activation_id FROM settings_inference_grants r CROSS JOIN expected e
          WHERE r.slot = 'conversation' AND r.domain = 'model' AND r.state = 'active'
          AND json_array_length(e.identity) = 5
          AND r.activation_id IN (json_extract(e.identity, '$[3]') || '-model',
                                  json_extract(e.identity, '$[3]') || '-conversation-model')
          AND json_type(r.grant_json, '$.version') = 'integer' AND json_extract(r.grant_json, '$.version') = 1
          AND json_extract(r.grant_json, '$.catalogVersion') = 'model-settings-v1'
          AND json_extract(r.grant_json, '$.identity.providerId') = json_extract(e.identity, '$[0]')
          AND json_extract(r.grant_json, '$.identity.modelId') = json_extract(e.identity, '$[1]')
          AND json_extract(r.grant_json, '$.identity.recipient') = json_extract(e.identity, '$[2]')
          AND json_extract(r.grant_json, '$.identity.authorityGeneration') = json_extract(e.identity, '$[3]')
          AND json_extract(r.grant_json, '$.identity.credentialEpoch') = json_extract(e.identity, '$[4]')
          AND (SELECT COUNT(*) FROM json_each(r.grant_json, '$.permissions') p
               WHERE json_extract(p.value, '$.purpose') = 'conversation_direct_photo') = 1
          AND EXISTS (SELECT 1 FROM json_each(r.grant_json, '$.permissions') p
               WHERE json_extract(p.value, '$.purpose') = 'conversation_direct_photo'
               AND json_extract(p.value, '$.policyVersion') = 'selected-inline-photo-group-with-local-caption-v4'
               AND json_type(p.value, '$.sourceKinds') = 'array' AND json_array_length(p.value, '$.sourceKinds') = 0
               AND json_type(p.value, '$.dataCategories') = 'array'
               AND json_array_length(p.value, '$.dataCategories') = 2
               AND EXISTS (SELECT 1 FROM json_each(p.value, '$.dataCategories') WHERE value = 'selected_photo_image')
               AND EXISTS (SELECT 1 FROM json_each(p.value, '$.dataCategories') WHERE value = 'selected_photo_question'))
        )sql";
        if (sqlite3_prepare_v2(db, sql, -1, &query, nullptr) != SQLITE_OK) return NO;
        if (sqlite3_bind_text(query, 1, static_cast<const char *>(key.bytes),
                              static_cast<int>(key.length), SQLITE_TRANSIENT) == SQLITE_OK &&
            sqlite3_step(query) == SQLITE_ROW) {
            const auto *bytes = sqlite3_column_text(query, 0);
            const auto count = sqlite3_column_bytes(query, 0);
            if (bytes && count > 0 && count <= 128)
                activation = [[NSString alloc] initWithBytes:bytes length:count encoding:NSUTF8StringEncoding];
            if (sqlite3_step(query) != SQLITE_DONE) activation = nil;
        }
        return sqlite3_finalize(query) == SQLITE_OK && activation != nil;
    }];
    return verified ? activation : nil;
}

- (BOOL)withPhotoWrite:(BOOL (^)(sqlite3 *))write current:(BOOL (^)(void))current {
    if (!write || !current || !self.isOpen)
        return NO;
    const auto outcome = _owner->withProtectedWriteTransaction(
        [&](sqlite3 *db) { return current() && write(db) && current(); },
        [&](const std::function<bool()> &finalize) {
            const auto once = finalize;
            return _commitGate(^BOOL {
              return current() && once();
            });
        });
    // The canonical owner quarantines uncertain settlements before returning.
    return outcome == opsqlite::ProtectedWriteResult::committed;
}
@end
