#pragma once

#include <cassert>
#include <string>
#include <SQLCipher/sqlite3.h>

static const std::string key(64, 'a');
static void sql(sqlite3 *db, const std::string &query) {
    assert(sqlite3_exec(db, query.c_str(), nullptr, nullptr, nullptr) == SQLITE_OK);
}
static void settings(sqlite3 *db) {
    sql(db, "CREATE TABLE settings_inference_grants(activation_id TEXT PRIMARY KEY, slot TEXT, "
            "domain TEXT, state TEXT, grant_json TEXT)");
    sql(db, "CREATE UNIQUE INDEX settings_inference_active_slot ON "
            "settings_inference_grants(slot,domain) WHERE state='active'");
    sql(db,
        "CREATE TABLE settings_joint_activation_receipts(activation_id TEXT PRIMARY KEY NOT NULL)");
}
static void core(sqlite3 *db) {
    sql(db, "CREATE TABLE source_records(id INTEGER)");
    sql(db, "CREATE TABLE transcript_segments(id INTEGER)");
    sql(db, "CREATE TABLE visit_question_periods(id INTEGER)");
    sql(db, "CREATE TABLE symptom_summary_runs(id INTEGER)");
    sql(db, "CREATE INDEX visit_question_period_scope ON visit_question_periods(id)");
    sql(db, "CREATE INDEX symptom_summary_order ON symptom_summary_runs(id)");
    sql(db, "CREATE INDEX transcript_segments_local_query_idx ON transcript_segments(id)");
    sql(db, "CREATE TRIGGER evidence_spans_require_source_insert AFTER INSERT ON source_records "
            "BEGIN SELECT 1; END");
    sql(db, "PRAGMA user_version=20");
}
