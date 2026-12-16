#pragma once
#include "CanonicalRead.h"
#include <string>

namespace orot::memory {
using canonical::texts;

// A new connection has neither this TEMP witness nor the same random stamp.
// Trigger writes roll back with their transaction. A lost guard fails closed.
constexpr const char *shareRevision = R"sql(
    SELECT stamp || ':' || data_version
    FROM temp.saved_memory_share_revision CROSS JOIN pragma_data_version
    WHERE length(stamp)=32 AND stamp NOT GLOB '*[^A-F0-9]*'
      AND (SELECT count(*) FROM temp.sqlite_schema
           WHERE type='trigger' AND tbl_name='manual_history_entries'
             AND name IN ('saved_memory_share_revision_INSERT',
                          'saved_memory_share_revision_UPDATE',
                          'saved_memory_share_revision_DELETE'))=3
)sql";

// Start at the selected tip. Never walk forward from a stale selection, skip a
// missing ancestor or export a correction note, historical text or metadata.
// UNION visits each identity once. A cycle never reaches an original, and
// long valid histories need no arbitrary correction-count cutoff.
constexpr const char *selection = R"sql(
    WITH RECURSIVE selected(id) AS (VALUES(?)), lineage(id, prior) AS (
        SELECT id, supersedes_id FROM main.manual_history_entries WHERE id=(SELECT id FROM selected)
        UNION
        SELECT h.id, h.supersedes_id
        FROM lineage l JOIN main.manual_history_entries h ON h.id=l.prior
    ), entries AS (
        SELECT h.id, h.supersedes_id, h.entry_kind, h.effective_date, h.date_known,
               h.recorded_at, h.ingested_at, h.payload_json AS p
        FROM lineage l JOIN main.manual_history_entries h ON h.id=l.id
    )
    SELECT json_array(root.id, json_extract(tip.p,'$.title'), json_extract(tip.p,'$.details'))
    FROM entries root, entries tip
    WHERE root.supersedes_id IS NULL AND tip.id=(SELECT id FROM selected)
      AND NOT EXISTS (
        SELECT 1 FROM entries e
        WHERE EXISTS (SELECT 1 FROM main.source_deletion_tombstones WHERE source_id=e.id)
           OR EXISTS (SELECT 1 FROM main.agent_memory_removed_sources WHERE source_id=e.id)
           OR (SELECT count(*) FROM main.manual_history_entries n WHERE n.supersedes_id=e.id)
               <> (e.id<>tip.id)
           OR NOT coalesce(
             json_valid(p) AND json_extract(p,'$.id')=e.id
             AND json_extract(p,'$.kind')=e.entry_kind
             AND e.entry_kind IN ('diagnosis_history','procedure','medication_context','note')
             AND json_extract(p,'$.recordedAt')=e.recorded_at
             AND json_extract(p,'$.ingestedAt')=e.ingested_at
             AND json_extract(p,'$.supersedesId') IS e.supersedes_id
             AND e.date_known IN (0,1)
             AND json_extract(p,'$.effectiveDate.status')=iif(e.date_known=1,'known','unknown')
             AND json_extract(p,'$.effectiveDate.date') IS e.effective_date
             AND json_extract(p,'$.provenance.origin')='user_reported'
             AND json_type(p,'$.provenance.sourceRecordIds')='array'
             AND json_array_length(p,'$.provenance.sourceRecordIds')=0
             AND json_type(p,'$.title')='text' AND json_type(p,'$.details')='text'
             AND length(trim(json_extract(p,'$.title')))>0
             AND length(trim(json_extract(p,'$.details')))>0
             AND json_extract(p,'$.reviewState.status') IN ('unreviewed','needs_review','reviewed')
             AND e.id NOT GLOB 'conversation-local-memory:*', 0)
      )
)sql";

// Conversation-authored history keeps its original receipt after a correction.
// A save can refer to an earlier user sentence. Both the command and its
// source must still have a matching, visible text-only completion. They count
// once when they are the same request. No conversation text leaves this query.
inline bool visibleOriginal(sqlite3 *db, NSString *root) {
    bool additional = [root hasPrefix:@"conversation-history-operation:"];
    if (!additional && ![root hasPrefix:@"conversation-history:"])
        return [root hasPrefix:@"manual-history-"];
    std::string query = additional
                            ? "SELECT json_array(h.request_id,h.operation_run_id,h.operation_key) "
                              "FROM main.conversation_history_operation_receipts"
                            : "SELECT 'conversation-history:'||h.request_id FROM "
                              "main.conversation_history_receipts";
    query += R"sql( h
        JOIN main.conversation_artifact_sessions s ON s.id=h.session_id
        JOIN main.conversation_artifact_generation g ON g.singleton=1 AND g.generation=s.generation
        WHERE h.entry_id=? AND s.hidden=0
          AND NOT EXISTS (SELECT 1 FROM main.conversation_artifact_removed_sessions WHERE id=s.id)
          AND 1+(h.request_id<>h.source_request_id)=(
            SELECT count(*) FROM main.conversation_requests r
            JOIN main.conversation_completions c ON c.request_id=r.id AND c.message_id=r.id
              AND c.session_id=r.session_id
            JOIN main.conversation_artifacts a ON a.id=c.message_id AND a.session_id=c.session_id
            WHERE r.id IN (h.request_id,h.source_request_id) AND r.session_id=s.id
              AND r.session_version=s.version AND r.status='completed'
              AND r.input_json IS NULL AND r.interruption_reason IS NULL
              AND r.created_at=a.created_at AND json_valid(a.result_json)
              AND json_extract(a.result_json,'$.status')='complete'
              AND json_extract(a.result_json,'$.id')=a.id
              AND json_extract(a.result_json,'$.sessionId')=s.id
              AND json_extract(a.result_json,'$.createdAt')=a.created_at
              AND json_type(a.result_json,'$.question')='text'
              AND json_extract(a.result_json,'$.question')=r.question
              AND json_type(a.result_json,'$.submittedInput') IS NULL
              AND json_type(a.result_json,'$.treatmentContext') IS NULL
              AND NOT EXISTS (SELECT 1 FROM main.conversation_request_sources WHERE request_id=a.id)
              AND NOT EXISTS (SELECT 1 FROM main.conversation_artifact_withdrawn_sources WHERE artifact_id=a.id)
              AND NOT EXISTS (SELECT 1 FROM main.conversation_deleted_artifacts WHERE id=a.id)
              AND NOT EXISTS (SELECT 1 FROM main.conversation_invalid_parents WHERE id=a.id)
              AND NOT EXISTS (SELECT 1 FROM main.source_deletion_tombstones WHERE source_id=a.id)
              AND NOT EXISTS (SELECT 1 FROM main.agent_memory_removed_sources WHERE source_id=a.id)
          )
    )sql";
    if (additional)
        query += " AND h.session_version=s.version";
    query += " LIMIT 2";
    auto matches = texts(db, query.c_str(), root);
    if (matches.count != 1)
        return false;
    if (!additional)
        return [matches.firstObject isEqualToString:root];
    NSString *suffix = [root substringFromIndex:@"conversation-history-operation:".length];
    return [matches.firstObject isEqualToString:suffix.stringByRemovingPercentEncoding];
}

inline NSString *currentBody(sqlite3 *db, NSString *identifier, NSString *revision) {
    if (!identifier.length || identifier.length > 2048 || !revision.length)
        return nil;
    auto versions = texts(db, shareRevision);
    if (versions.count != 1 || ![versions.firstObject isEqualToString:revision])
        return nil;
    auto rows = texts(db, selection, identifier);
    if (rows.count != 1)
        return nil;
    NSData *data = [rows.firstObject dataUsingEncoding:NSUTF8StringEncoding];
    NSArray *parts = [NSJSONSerialization JSONObjectWithData:data options:0 error:nil];
    if (![parts isKindOfClass:NSArray.class] || parts.count != 3 ||
        ![parts[0] isKindOfClass:NSString.class] || ![parts[1] isKindOfClass:NSString.class] ||
        ![parts[2] isKindOfClass:NSString.class] || !visibleOriginal(db, parts[0]))
        return nil;
    return [NSString stringWithFormat:@"%@\n%@", parts[1], parts[2]];
}
} // namespace orot::memory
