#import "CanonicalOwnedSentPhotoConnection.h"
#import <React/RCTBridgeModule.h>

#ifndef OP_SQLITE_USE_SQLCIPHER
#define OP_SQLITE_USE_SQLCIPHER 1
#endif
#include "../../node_modules/@op-engineering/op-sqlite/cpp/sqlcipher/sqlite3.h"
#include "../../node_modules/@op-engineering/op-sqlite/cpp/OrotCanonicalLocalOpen.hpp"
#include "../../node_modules/@op-engineering/op-sqlite/ios/OrotLocalRuntimeHolder+OPSQLite.h"

namespace {
NSString *readPhotoSendActivation(sqlite3 *db, NSData *key) {
    if (!key.length || key.length > 4096) return nil;
    NSString *activation = nil;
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
    if (sqlite3_prepare_v2(db, sql, -1, &query, nullptr) != SQLITE_OK) return nil;
    if (sqlite3_bind_text(query, 1, static_cast<const char *>(key.bytes),
                          static_cast<int>(key.length), SQLITE_TRANSIENT) == SQLITE_OK &&
        sqlite3_step(query) == SQLITE_ROW) {
        const auto *bytes = sqlite3_column_text(query, 0);
        const auto count = sqlite3_column_bytes(query, 0);
        if (bytes && count > 0 && count <= 128)
            activation = [[NSString alloc] initWithBytes:bytes length:count encoding:NSUTF8StringEncoding];
        if (sqlite3_step(query) != SQLITE_DONE) activation = nil;
    }
    return sqlite3_finalize(query) == SQLITE_OK ? activation : nil;
}

constexpr auto enrollmentSchema = R"sql(
    CREATE TABLE IF NOT EXISTS conversation_photo_local_enrollment (
        singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
        selection_key TEXT NOT NULL, send_activation TEXT NOT NULL, device_generation TEXT NOT NULL
    );
    CREATE TRIGGER IF NOT EXISTS conversation_photo_local_enrollment_replaced
    AFTER UPDATE OF device_generation ON conversation_photo_local_enrollment
    WHEN OLD.device_generation != NEW.device_generation BEGIN
        UPDATE conversation_sent_photo_groups SET state = 'retired' WHERE enrollment = OLD.device_generation;
    END;
    CREATE TRIGGER IF NOT EXISTS conversation_photo_local_enrollment_revoked
    AFTER DELETE ON conversation_photo_local_enrollment BEGIN
        UPDATE conversation_sent_photo_groups SET state = 'retired' WHERE enrollment = OLD.device_generation;
    END;
)sql";

bool bind(sqlite3_stmt *stmt, int position, NSString *value, NSUInteger max) {
    NSData *bytes = [value dataUsingEncoding:NSUTF8StringEncoding];
    return bytes.length && bytes.length <= max &&
        sqlite3_bind_text(stmt, position, static_cast<const char *>(bytes.bytes),
                          static_cast<int>(bytes.length), SQLITE_TRANSIENT) == SQLITE_OK;
}
} // namespace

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
    __block NSString *activation = nil;
    const BOOL verified = [self withPhotoRead:^BOOL(sqlite3 *db) {
        activation = readPhotoSendActivation(db, key);
        return activation != nil;
    }];
    return verified ? activation : nil;
}

- (NSString *)photoEnrollmentForSelectionKey:(NSString *)selectionKey {
    NSData *key = [selectionKey dataUsingEncoding:NSUTF8StringEncoding];
    __block NSString *generation = nil;
    const BOOL verified = [self withPhotoRead:^BOOL(sqlite3 *db) {
        NSString *activation = readPhotoSendActivation(db, key);
        if (!activation) return NO;
        sqlite3_stmt *stmt = nullptr;
        constexpr auto sql = "SELECT device_generation FROM conversation_photo_local_enrollment "
                             "WHERE singleton = 1 AND selection_key = ? AND send_activation = ?";
        if (sqlite3_prepare_v2(db, sql, -1, &stmt, nullptr) != SQLITE_OK) return NO;
        if (bind(stmt, 1, selectionKey, 4096) && bind(stmt, 2, activation, 128) &&
            sqlite3_step(stmt) == SQLITE_ROW && sqlite3_column_bytes(stmt, 0) == 64) {
            generation = [[NSString alloc] initWithBytes:sqlite3_column_text(stmt, 0)
                                                  length:64 encoding:NSUTF8StringEncoding];
            if (sqlite3_step(stmt) != SQLITE_DONE) generation = nil;
        }
        return sqlite3_finalize(stmt) == SQLITE_OK && generation != nil;
    }];
    return verified ? generation : nil;
}

- (BOOL)persistPhotoEnrollmentForSelectionKey:(NSString *)selectionKey
                                  activation:(NSString *)activation
                                  generation:(NSString *)generation
                                     current:(BOOL (^)(void))current {
    NSData *key = [selectionKey dataUsingEncoding:NSUTF8StringEncoding];
    return [self withPhotoWrite:^BOOL(sqlite3 *db) {
        if (![readPhotoSendActivation(db, key) isEqualToString:activation] ||
            sqlite3_exec(db, enrollmentSchema, nullptr, nullptr, nullptr) != SQLITE_OK) return NO;
        sqlite3_stmt *stmt = nullptr;
        constexpr auto sql = "INSERT INTO conversation_photo_local_enrollment VALUES(1,?,?,?) "
                             "ON CONFLICT(singleton) DO UPDATE SET selection_key=excluded.selection_key, "
                             "send_activation=excluded.send_activation, device_generation=excluded.device_generation";
        if (sqlite3_prepare_v2(db, sql, -1, &stmt, nullptr) != SQLITE_OK) return NO;
        const bool saved = bind(stmt, 1, selectionKey, 4096) && bind(stmt, 2, activation, 128) &&
            generation.length == 64 && bind(stmt, 3, generation, 64) &&
            sqlite3_step(stmt) == SQLITE_DONE && sqlite3_changes(db) == 1;
        return sqlite3_finalize(stmt) == SQLITE_OK && saved;
    } current:current];
}

- (BOOL)revokePhotoEnrollment:(NSString *)generation current:(BOOL (^)(void))current {
    return [self withPhotoWrite:^BOOL(sqlite3 *db) {
        sqlite3_stmt *stmt = nullptr;
        constexpr auto sql = "DELETE FROM conversation_photo_local_enrollment WHERE device_generation = ?";
        if (sqlite3_prepare_v2(db, sql, -1, &stmt, nullptr) != SQLITE_OK) return NO;
        const bool retired = bind(stmt, 1, generation, 64) && sqlite3_step(stmt) == SQLITE_DONE;
        return sqlite3_finalize(stmt) == SQLITE_OK && retired;
    } current:current];
}

+ (id)photoPickerForRegistry:(id)registry {
    if (![registry isKindOfClass:RCTModuleRegistry.class]) return nil;
    return [(RCTModuleRegistry *)registry moduleForName:"MedicalDocumentImportModule" lazilyLoadIfNecessary:YES];
}

- (NSArray<NSString *> *)photoMembersForSession:(NSString *)session
    version:(int64_t)version generation:(int64_t)generation enrollment:(NSString *)enrollment {
    NSMutableArray<NSString *> *matches = [NSMutableArray array];
    const BOOL admitted = [self withPhotoRead:^BOOL(sqlite3 *db) {
        sqlite3_stmt *stmt = nullptr;
        constexpr auto sql = "SELECT g.reply FROM conversation_sent_photo_groups g "
            "JOIN conversation_direct_photo_replies p ON p.id = g.reply AND p.session_id = g.session "
            "WHERE g.session = ? AND g.version = ? AND g.generation = ? AND g.enrollment = ? "
            "AND g.state = 'committed' ORDER BY g.reply";
        if (sqlite3_prepare_v2(db, sql, -1, &stmt, nullptr) != SQLITE_OK) return NO;
        bool ok = bind(stmt, 1, session, 512) && sqlite3_bind_int64(stmt, 2, version) == SQLITE_OK &&
            sqlite3_bind_int64(stmt, 3, generation) == SQLITE_OK && bind(stmt, 4, enrollment, 64);
        int status = SQLITE_MISUSE;
        while (ok && (status = sqlite3_step(stmt)) == SQLITE_ROW) {
            const auto *text = sqlite3_column_text(stmt, 0);
            NSString *reply = text ? [NSString stringWithUTF8String:reinterpret_cast<const char *>(text)] : nil;
            if (!reply) { ok = false; break; }
            [matches addObject:reply];
        }
        return sqlite3_finalize(stmt) == SQLITE_OK && ok && status == SQLITE_DONE;
    }];
    return admitted ? matches : nil;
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
