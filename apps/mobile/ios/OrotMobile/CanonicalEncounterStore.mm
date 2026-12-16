#import "CanonicalEncounterStore.h"
#import "ConversationMaterialQuery.h"
#import <React/RCTBridgeModule.h>
#ifndef OP_SQLITE_USE_SQLCIPHER
#define OP_SQLITE_USE_SQLCIPHER 1
#endif
// This connection runs on the bundled SQLCipher, whose 64-bit change count
// also exists when the app's deployment target predates the system declaration.
#include "../../node_modules/@op-engineering/op-sqlite/cpp/sqlcipher/sqlite3.h"
#include "../../node_modules/@op-engineering/op-sqlite/cpp/OrotCanonicalLocalOpen.hpp"
#include "../../node_modules/@op-engineering/op-sqlite/ios/OrotLocalRuntimeHolder+OPSQLite.h"

namespace {
struct Statement {
    sqlite3_stmt *value = nullptr;
    ~Statement() { sqlite3_finalize(value); }
};

// Every query is fixed native SQL. The route may name the selected source,
// not a table, SQL expression, connection, or private settings record.
NSArray<NSString *> *texts(sqlite3 *db, const char *sql, NSString *parameter = nil,
                           NSInteger offset = -1) {
    Statement statement;
    if (sqlite3_prepare_v2(db, sql, -1, &statement.value, nullptr) != SQLITE_OK)
        return nil;
    if (parameter &&
        sqlite3_bind_text(statement.value, 1, parameter.UTF8String,
                          (int)[parameter lengthOfBytesUsingEncoding:NSUTF8StringEncoding],
                          SQLITE_TRANSIENT) != SQLITE_OK)
        return nil;
    if (offset >= 0 && sqlite3_bind_int64(statement.value, 2, offset) != SQLITE_OK)
        return nil;
    NSMutableArray<NSString *> *rows = [NSMutableArray array];
    int status;
    while ((status = sqlite3_step(statement.value)) == SQLITE_ROW) {
        const auto *bytes = sqlite3_column_text(statement.value, 0);
        const int size = sqlite3_column_bytes(statement.value, 0);
        if (!bytes || size < 0 || size > 2000000)
            return nil;
        NSString *row = [[NSString alloc] initWithBytes:bytes
                                                 length:size
                                               encoding:NSUTF8StringEncoding];
        if (!row)
            return nil;
        [rows addObject:row];
    }
    return status == SQLITE_DONE ? rows : nil;
}

bool liveSource(sqlite3 *db, NSString *source) {
    auto removed =
        texts(db, "SELECT name FROM main.sqlite_schema WHERE type='table' "
                  "AND name IN ('source_deletion_tombstones','agent_memory_removed_sources')");
    if (!removed)
        return false;
    for (NSString *name in removed) {
        const auto sql =
            [name isEqualToString:@"source_deletion_tombstones"]
                ? "SELECT source_id FROM source_deletion_tombstones WHERE source_id=? LIMIT 1"
                : "SELECT source_id FROM agent_memory_removed_sources WHERE source_id=? LIMIT 1";
        auto rows = texts(db, sql, source);
        if (!rows || rows.count)
            return false;
    }
    return true;
}

NSDictionary<NSString *, id> *snapshot(sqlite3 *db, NSString *source, NSInteger offset) {
    if (!liveSource(db, source))
        return nil;
    auto recording = texts(db,
                           "SELECT payload_json FROM source_records WHERE id=? "
                           "AND json_extract(payload_json,'$.sourceKind')='audio_recording'",
                           source);
    auto grant = texts(db, "SELECT grant_json FROM settings_inference_grants WHERE "
                           "slot='conversation' AND domain='model' AND state='active' LIMIT 2");
    if (recording.count != 1 || grant.count != 1)
        return nil;
    auto page =
        texts(db,
              "SELECT candidate.payload_json FROM transcript_segments candidate "
              "WHERE json_extract(candidate.payload_json,'$.recordingSourceId')=? AND NOT EXISTS ("
              "SELECT 1 FROM transcript_segments newer "
              "WHERE json_extract(newer.payload_json,'$.recordingSourceId')=?1 "
              "AND "
              "json_extract(newer.payload_json,'$.transcriptId')=json_extract(candidate.payload_"
              "json,'$.transcriptId') "
              "AND "
              "json_extract(newer.payload_json,'$.revision')>json_extract(candidate.payload_json,'$"
              ".revision')) "
              "ORDER BY json_extract(candidate.payload_json,'$.segmentOrdinal'), candidate.id "
              "LIMIT 8 OFFSET ?2",
              source, offset);
    auto dataVersion = texts(db, "PRAGMA main.data_version");
    if (!page.count || dataVersion.count != 1)
        return nil;
    return @{
        @"source" : recording[0],
        @"grant" : grant[0],
        @"segments" : page,
        @"changes" : @(sqlite3_total_changes64(db)),
        @"dataVersion" : dataVersion[0],
    };
}
// Keep the same owner, tombstone and generation rules as conversationStoredPhotoLinks.
constexpr const char *storedPhotoReplyOwner = R"sql(
    SELECT p.id
    FROM conversation_direct_photo_replies p
    JOIN conversation_artifact_sessions s ON s.id = p.session_id
    JOIN conversation_artifact_generation g ON g.singleton = 1 AND s.generation = g.generation
    WHERE p.id = ? AND s.id = ? AND s.version = ? AND s.hidden = 0
    AND NOT EXISTS (SELECT 1 FROM conversation_artifact_removed_sessions m WHERE m.id = s.id)
    AND NOT EXISTS (SELECT 1 FROM conversation_deleted_artifacts d WHERE d.id = p.id)
    AND NOT EXISTS (SELECT 1 FROM conversation_invalid_parents d WHERE d.id = p.id)
)sql";

bool ownsStoredPhotoReply(sqlite3 *db, NSString *reply, NSString *session, NSInteger version) {
    Statement statement;
    return sqlite3_prepare_v2(db, storedPhotoReplyOwner, -1, &statement.value, nullptr) ==
               SQLITE_OK &&
           sqlite3_bind_text(statement.value, 1, reply.UTF8String,
                             (int)[reply lengthOfBytesUsingEncoding:NSUTF8StringEncoding],
                             SQLITE_TRANSIENT) == SQLITE_OK &&
           sqlite3_bind_text(statement.value, 2, session.UTF8String,
                             (int)[session lengthOfBytesUsingEncoding:NSUTF8StringEncoding],
                             SQLITE_TRANSIENT) == SQLITE_OK &&
           sqlite3_bind_int64(statement.value, 3, version) == SQLITE_OK &&
           sqlite3_step(statement.value) == SQLITE_ROW &&
           sqlite3_step(statement.value) == SQLITE_DONE;
}
} // namespace

@implementation OrotCanonicalEncounterStore {
    std::shared_ptr<const opsqlite::CanonicalLocalOwnership> _owner;
}

- (nullable instancetype)initWithModuleRegistry:(id)registry {
    if (!(self = [super init]) || ![registry isKindOfClass:RCTModuleRegistry.class])
        return nil;
    id module = [(RCTModuleRegistry *)registry moduleForName:"OPSQLite" lazilyLoadIfNecessary:NO];
    if (![module isKindOfClass:OPSQLite.class])
        return nil;
    const auto holder = [(OPSQLite *)module orotInstalledRuntimeHolder];
    _owner = holder ? holder->canonicalOwner() : nullptr;
    return self.isOpen ? self : nil;
}

- (BOOL)isOpen {
    return _owner && _owner->isOpen();
}

- (BOOL)withSource:(NSString *)source
            offset:(NSInteger)offset
           inspect:(BOOL(NS_NOESCAPE ^)(NSDictionary<NSString *, id> *))inspect {
    if (!_owner || !source.length || offset < 0 || !inspect)
        return NO;
    return _owner->withProtectedReadFence([&](sqlite3 *db) {
        auto value = snapshot(db, source, offset);
        return value && _owner->isOpen() && inspect(value);
    });
}

- (BOOL)withConversationMaterial:(NSString *)identifier
                         inspect:(BOOL(NS_NOESCAPE ^)(NSString *))inspect {
    if (!_owner || !identifier.length || !inspect)
        return NO;
    // The original driver holds its live connection and excludes competing writes
    // until the synchronous presentation or item handoff returns.
    return _owner->withProtectedReadFence([&](sqlite3 *db) {
        auto rows = texts(db, OrotConversationMaterialQuery(), identifier);
        return rows.count == 1 && _owner->isOpen() && inspect(rows[0]);
    });
}

- (BOOL)withStoredPhotoReply:(NSString *)reply
                     session:(NSString *)session
                     version:(NSInteger)version
                     publish:(BOOL(NS_NOESCAPE ^)(void))publish {
    if (!_owner || !reply.length || !session.length || version < 0 || !publish)
        return NO;
    // Only the bounded file publication may run inside this canonical read fence.
    return _owner->withProtectedReadFence([&](sqlite3 *db) {
        return ownsStoredPhotoReply(db, reply, session, version) && _owner->isOpen() && publish();
    });
}

- (BOOL)withPendingConversationPhotoCleanup:(NSString *)source
                                    discard:(BOOL(NS_NOESCAPE ^)(void))discard {
    if (!_owner || source.length != 36 || !discard)
        return NO;
    return _owner->withProtectedReadFence([&](sqlite3 *db) {
        auto rows = texts(db,
                          "SELECT p.source_id FROM conversation_session_photo_cleanup p "
                          "WHERE p.source_id=? AND p.pending=1 "
                          "AND EXISTS (SELECT 1 FROM conversation_request_removed_sources m WHERE "
                          "m.id=p.source_id) "
                          "AND NOT EXISTS (SELECT 1 FROM source_records d WHERE d.id=p.source_id) "
                          "AND NOT EXISTS (SELECT 1 FROM conversation_request_sources x WHERE "
                          "x.source_id=p.source_id)",
                          source);
        return rows.count == 1 && _owner->isOpen() && discard();
    });
}
@end
