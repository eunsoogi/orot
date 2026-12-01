#import "CanonicalEncounterStore.h"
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
@end
