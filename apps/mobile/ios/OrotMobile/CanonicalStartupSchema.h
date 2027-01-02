#pragma once
#include <SQLCipher/sqlite3.h>

namespace orot {
inline bool readTrue(sqlite3 *handle, const char *query) {
    sqlite3_stmt *statement = nullptr;
    const int prepared = sqlite3_prepare_v2(handle, query, -1, &statement, nullptr);
    const bool valid = prepared == SQLITE_OK && sqlite3_step(statement) == SQLITE_ROW &&
                       sqlite3_column_int(statement, 0) == 1 &&
                       sqlite3_step(statement) == SQLITE_DONE;
    sqlite3_finalize(statement);
    return valid;
}

inline bool verifyCommittedSetup(sqlite3 *handle) {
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
} // namespace orot
