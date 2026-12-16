#import <Foundation/Foundation.h>
#include <cassert>
#include <cstdio>
#include <cstdlib>
#include <sqlite3.h>
#include "SavedMemoryShareRead.h"

namespace {
void execute(sqlite3 *database, const char *query) {
    if (sqlite3_exec(database, query, nullptr, nullptr, nullptr) != SQLITE_OK) {
        fprintf(stderr, "Synthetic setup failed: %s\n", sqlite3_errmsg(database));
        abort();
    }
}

// Only a disposable in-memory host. The app never opens a handle to export.
void seed(sqlite3 *db) {
    execute(db, R"sql(
        CREATE TABLE manual_history_entries(
            id TEXT PRIMARY KEY,entry_kind TEXT,effective_date TEXT,date_known INTEGER,
            recorded_at TEXT,ingested_at TEXT,supersedes_id TEXT,payload_json TEXT);
        CREATE TABLE agent_memory_removed_sources(source_id TEXT);
        CREATE TABLE source_deletion_tombstones(source_id TEXT);
        CREATE TEMP TABLE saved_memory_share_revision(stamp TEXT);
        INSERT INTO saved_memory_share_revision VALUES(hex(randomblob(16)));
        CREATE TABLE conversation_history_receipts(entry_id TEXT,session_id TEXT,
                                                    request_id TEXT,source_request_id TEXT);
        CREATE TABLE conversation_history_operation_receipts(entry_id TEXT,session_id TEXT,
            request_id TEXT,source_request_id TEXT,session_version INT,operation_run_id TEXT,operation_key TEXT);
        CREATE TABLE conversation_artifact_sessions(id TEXT,hidden INT,version INT,generation INT);
        CREATE TABLE conversation_artifact_generation(singleton INT,generation INT);
        CREATE TABLE conversation_requests(id TEXT PRIMARY KEY,session_id TEXT,session_version INT,
            status TEXT,question TEXT,created_at TEXT,input_json TEXT,interruption_reason TEXT);
        CREATE TABLE conversation_artifacts(id TEXT PRIMARY KEY,session_id TEXT,created_at TEXT,result_json TEXT);
        CREATE TABLE conversation_completions(request_id TEXT PRIMARY KEY,session_id TEXT,message_id TEXT);
        CREATE TABLE conversation_artifact_withdrawn_sources(artifact_id TEXT,record_kind TEXT,record_id TEXT);
        CREATE TABLE conversation_request_sources(request_id TEXT,source_id TEXT);
        CREATE TABLE conversation_artifact_removed_sessions(id TEXT);
        CREATE TABLE conversation_deleted_artifacts(id TEXT);
        CREATE TABLE conversation_invalid_parents(id TEXT);
        INSERT INTO conversation_artifact_generation VALUES(1,7);
        INSERT INTO conversation_artifact_sessions VALUES('session',0,2,7);
        INSERT INTO conversation_requests VALUES
            ('request','session',2,'completed','synthetic','2026-01-01T00:00:00Z',NULL,NULL),
            ('prior','session',2,'completed','additional','2025-12-31T00:00:00Z',NULL,NULL);
        INSERT INTO conversation_completions SELECT id,session_id,id FROM conversation_requests;
        INSERT INTO conversation_artifacts
            SELECT id,session_id,created_at,json_object('id',id,'sessionId',session_id,
                'createdAt',created_at,'question',question,'status','complete') FROM conversation_requests;
        INSERT INTO conversation_history_receipts VALUES(
            'conversation-history:request','session','request','request');
        INSERT INTO conversation_history_operation_receipts VALUES(
            'conversation-history-operation:%5B%22request%22%2C%22run%22%2C%22tool-2%22%5D',
            'session','request','prior',2,'run','tool-2');
    )sql");
    for (NSString *verb in @[ @"INSERT", @"UPDATE", @"DELETE" ]) {
        NSString *trigger = [NSString
            stringWithFormat:
                @"CREATE TEMP TRIGGER saved_memory_share_revision_%@ AFTER %@ ON "
                @"main.manual_history_entries "
                 "BEGIN UPDATE saved_memory_share_revision SET stamp=hex(randomblob(16)); END",
                verb, verb];
        execute(db, trigger.UTF8String);
    }
    execute(db, R"sql(
        WITH items(id, prior, details) AS (
            VALUES('manual-history-first',NULL,'first'),
                  ('manual-history-tip','manual-history-first','current'),
                  ('manual-history-orphan','missing','orphan'),
                  ('manual-history-standalone',NULL,'standalone'),
                  ('manual-history-cycle-1','manual-history-cycle-2','cycle'),
                  ('manual-history-cycle-2','manual-history-cycle-1','cycle'),
                  ('conversation-history-operation:%5B%22request%22%2C%22run%22%2C%22tool-2%22%5D',NULL,'additional'),
                  ('conversation-local-memory:auto:request',NULL,'private'),
                  ('conversation-history:request',NULL,'synthetic')
        )
        INSERT INTO manual_history_entries
        SELECT id,'note',NULL,0,'2026-01-01T00:00:00Z','2026-01-01T00:00:00Z',prior,
          json_patch(json_object('id',id,'title','합성','details',details,'kind','note',
              'recordedAt','2026-01-01T00:00:00Z','ingestedAt','2026-01-01T00:00:00Z',
              'effectiveDate',json_object('status','unknown'),
              'reviewState',json_object('status','unreviewed'),
              'provenance',json_object('origin','user_reported','sourceRecordIds',json_array())),
              json_object('supersedesId',prior))
        FROM items;
    )sql");
}

NSString *revision(sqlite3 *db) {
    return orot::canonical::texts(db, orot::memory::shareRevision).firstObject;
}
} // namespace

int main() {
    @autoreleasepool {
        sqlite3 *db = nullptr;
        assert(sqlite3_open(":memory:", &db) == SQLITE_OK);
        seed(db);
        NSString *stamp = revision(db);
        NSString *tip = @"manual-history-tip";
        NSString *source = @"conversation-history:request";
        using orot::memory::currentBody;
        assert([currentBody(db, @"manual-history-standalone", stamp)
            isEqualToString:@"합성\nstandalone"]);
        assert(!currentBody(db, @"manual-history-cycle-1", stamp));
        assert([currentBody(db, tip, stamp) isEqualToString:@"합성\ncurrent"]);
        assert(!currentBody(db, tip, @"other-owner"));
        assert(!currentBody(db, @"manual-history-orphan", stamp));
        assert(!currentBody(db, @"manual-history-first", stamp));
        assert(!currentBody(db, @"conversation-local-memory:auto:request", stamp));
        assert([currentBody(db, source, stamp) isEqualToString:@"합성\nsynthetic"]);
        // Correcting a user sentence does not detach it from the source's access rules.
        execute(db, R"sql(
            BEGIN;
            UPDATE manual_history_entries SET supersedes_id='conversation-history:request',
                payload_json=json_set(payload_json,'$.supersedesId','conversation-history:request')
            WHERE id='manual-history-tip';
        )sql");
        NSString *corrected = revision(db);
        assert(!currentBody(db, source, corrected) && !currentBody(db, tip, stamp));
        assert([currentBody(db, tip, corrected) isEqualToString:@"합성\ncurrent"]);
        execute(db, "INSERT INTO conversation_artifact_withdrawn_sources "
                    "VALUES('request','note','gone')");
        assert(!currentBody(db, tip, corrected));
        execute(db, "ROLLBACK; BEGIN; UPDATE conversation_requests SET status='interrupted'");
        assert(!currentBody(db, source, stamp));
        execute(db, "ROLLBACK; BEGIN; UPDATE conversation_artifact_generation SET generation=99");
        assert(!currentBody(db, source, stamp));
        execute(db, "ROLLBACK; BEGIN; UPDATE conversation_artifacts "
                    "SET result_json=json_set(result_json,'$.status','unavailable')");
        assert(!currentBody(db, source, stamp));
        execute(db, "ROLLBACK; BEGIN; INSERT INTO conversation_deleted_artifacts "
                    "SELECT id FROM conversation_artifacts");
        assert(!currentBody(db, source, stamp));
        execute(db, "ROLLBACK");
        assert([currentBody(db, source, stamp) isEqualToString:@"합성\nsynthetic"]);
        NSString *operation =
            @"conversation-history-operation:%5B%22request%22%2C%22run%22%2C%22tool-2%22%5D";
        assert([currentBody(db, operation, stamp) isEqualToString:@"합성\nadditional"]);
        for (
            const char *change : {
                "INSERT INTO conversation_artifact_withdrawn_sources VALUES('prior','note','gone')",
                "DELETE FROM conversation_completions WHERE request_id='prior'",
                "UPDATE conversation_completions SET message_id='other' WHERE request_id='request'",
                "UPDATE conversation_requests SET question='other' WHERE id='prior'",
                "UPDATE conversation_requests SET created_at='other' WHERE id='prior'",
                "UPDATE conversation_requests SET input_json='{}' WHERE id='prior'",
                "INSERT INTO conversation_request_sources VALUES('prior','attachment')",
                "UPDATE conversation_requests SET session_version=3 WHERE id='prior'",
            }) {
            execute(db, "BEGIN");
            execute(db, change);
            if (currentBody(db, operation, stamp)) {
                fputs("A withdrawn or mismatched conversation source remained shareable.\n",
                      stderr);
                return 1;
            }
            execute(db, "ROLLBACK");
            assert(currentBody(db, operation, stamp));
        }
        execute(db, "UPDATE conversation_history_operation_receipts SET operation_key='tool-3'");
        assert(!currentBody(db, operation, stamp));
        execute(db, "UPDATE conversation_artifact_sessions SET hidden=1");
        assert(!currentBody(db, source, stamp));
        execute(db, "UPDATE conversation_artifact_sessions SET hidden=0,version=3");
        assert(!currentBody(db, source, stamp));
        execute(db, "UPDATE conversation_artifact_sessions SET version=2;"
                    "DELETE FROM conversation_history_receipts");
        assert(!currentBody(db, source, stamp));
        execute(db, "UPDATE manual_history_entries SET payload_json=payload_json");
        assert(!currentBody(db, tip, stamp));
        stamp = revision(db);
        assert([currentBody(db, tip, stamp) isEqualToString:@"합성\ncurrent"]);
        execute(db, "INSERT INTO source_deletion_tombstones VALUES('manual-history-first')");
        assert(!currentBody(db, tip, stamp));
        assert(sqlite3_close(db) == SQLITE_OK);
        puts("Saved Memory native exact-primary SQL checks passed.");
    }
    return 0;
}
