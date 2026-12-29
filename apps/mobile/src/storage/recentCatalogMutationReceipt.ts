import {
  localConversationMemoryIdPrefix,
  type SqlExecutor,
} from '@orot/storage';

import { matchingSummarySymptomPeriod } from './symptomSummaryQuarantine';

const journal = 'recent_catalog_revision_v1';
const operations = ['INSERT', 'UPDATE', 'DELETE'] as const;

// Exact projection dependencies, not health observation/dose/workout tables.
// A raw health mutation affects Recent only through these committed rows.
const watched = [
  'source_records',
  'source_deletion_tombstones',
  'manual_history_entries',
  'agent_memory_records',
  'agent_memory_removed_sources',
  'typed_deletion_markers',
  'memory_parent_quarantine',
  'transcript_segments',
  'symptom_summary_runs',
  'symptom_summary_sources',
  'symptom_summary_periods',
  'symptom_entries',
  'legacy_symptom_deleted',
  'summary_period_policy',
  'conversation_invalid_summaries',
  'standalone_summary_body_receipts',
  'saved_report_source_edits',
  'generated_summary_catalog_revisions',
  'daily_report_revisions',
  'daily_report_heads',
  'visit_questions',
  'visit_question_revisions',
  'visit_period_policy',
  'conversation_artifacts',
  'conversation_requests',
  'conversation_completions',
  'conversation_artifact_sessions',
  'conversation_artifact_generation',
  'conversation_invalid_parents',
  'conversation_deleted_artifacts',
  'conversation_artifact_removed_sessions',
] as const;
type Watched = (typeof watched)[number];
const names = (table: Watched) =>
  operations.map(operation => `${journal}_${table}_${operation.toLowerCase()}`);
const plan = watched.map(table => ({ table, triggers: names(table) }));
/** Every trigger an existing watched table must own, one row each. */
const required = JSON.stringify(
  plan.flatMap(({ table, triggers }) =>
    triggers.map(trigger => ({ table, trigger })),
  ),
);

function relevant(table: Watched, row: 'OLD' | 'NEW') {
  if (table === 'symptom_entries')
    return `EXISTS (SELECT 1 FROM legacy_symptom_deleted WHERE id=${row}.id)
      AND EXISTS (SELECT 1 FROM symptom_summary_periods p WHERE (${matchingSummarySymptomPeriod(row)}))`;
  if (table === 'source_records')
    return `CASE WHEN json_valid(${row}.payload_json)
      THEN json_extract(${row}.payload_json,'$.sourceKind') IN ('audio_recording','medical_document') ELSE 1 END`;
  if (table === 'source_deletion_tombstones')
    return `EXISTS (SELECT 1 FROM source_records h WHERE h.id=${row}.source_id
      AND (CASE WHEN json_valid(h.payload_json)
        THEN json_extract(h.payload_json,'$.sourceKind') IN ('audio_recording','medical_document') ELSE 1 END))`;
  if (table === 'manual_history_entries')
    return `${row}.entry_kind='note' AND substr(${row}.id,1,${localConversationMemoryIdPrefix.length})='${localConversationMemoryIdPrefix}'`;
  if (table === 'typed_deletion_markers')
    return `${row}.marker_table='saved_agent_memory' AND ${row}.kind='reviewed_memory'`;
  if (table === 'transcript_segments')
    return `CASE WHEN json_valid(${row}.payload_json)
      THEN json_extract(${row}.payload_json,'$.supersedesId') IS NOT NULL ELSE 1 END`;
  return '1';
}

/** The exact stock event definitions also attest derived revision increases. */
export function recentCatalogMutationEvents(present: ReadonlySet<unknown>) {
  const events: {
    table: string;
    event: (typeof operations)[number];
    guard: string;
    name: string;
    sql: string;
  }[] = [];
  for (const { table, triggers } of plan) {
    if (!present.has(table)) continue;
    if (
      table === 'symptom_entries' &&
      (!present.has('legacy_symptom_deleted') ||
        !present.has('symptom_summary_periods'))
    )
      continue;
    for (const [index, operation] of operations.entries()) {
      const guard =
        operation === 'INSERT'
          ? relevant(table, 'NEW')
          : operation === 'DELETE'
            ? relevant(table, 'OLD')
            : `(${relevant(table, 'OLD')}) OR (${relevant(table, 'NEW')})`;
      events.push({
        table,
        event: operation,
        guard,
        name: triggers[index]!,
        sql: `CREATE TRIGGER IF NOT EXISTS ${triggers[index]} AFTER ${operation}
        ON ${table} WHEN ${guard} BEGIN
        UPDATE ${journal} SET revision=revision+1 WHERE singleton=1; END`,
      });
    }
  }
  return events;
}
export const recentCatalogMutationTableSql = `CREATE TABLE IF NOT EXISTS ${journal} (singleton INTEGER PRIMARY KEY
    CHECK(singleton=1), revision INTEGER NOT NULL)`;

/** The singleton contains no record identifiers, bodies, or provider inputs.
 * Available tables get source-owner triggers before publication. Optional
 * tables that appear later leave proof unavailable until their schema is enrolled. */
export async function setupRecentCatalogMutationReceipt(tx: SqlExecutor) {
  await tx.execute(recentCatalogMutationTableSql);
  await tx.execute(`INSERT OR IGNORE INTO ${journal} VALUES (1,0)`);
  const { rows } = await tx.execute(
    `SELECT name FROM sqlite_master
      WHERE (type='table' AND name IN (SELECT value FROM json_each(?)))
        OR (type='trigger' AND name GLOB '${journal}_*')`,
    [JSON.stringify(watched)],
  );
  const installed = new Set(rows.map(row => row.name));
  for (const event of recentCatalogMutationEvents(installed))
    if (!installed.has(event.name)) await tx.execute(event.sql);
}

/** A missing/changed schema is unknown, never a claim that the catalog
 * survived. Both snapshots must be inside the exact HealthKit transaction, so
 * this lists the schema once per kind instead of once per expected trigger. */
export async function readRecentCatalogMutationReceipt(
  sql: SqlExecutor | undefined,
) {
  if (!sql) return;
  try {
    const [row] = (
      await sql.execute(
        `SELECT revision,schema_version FROM ${journal} CROSS JOIN pragma_schema_version
      WHERE singleton=1 AND NOT EXISTS (
        SELECT 1 FROM json_each(?) p
        WHERE json_extract(p.value,'$.table') IN (SELECT name FROM sqlite_master WHERE type='table')
          AND (json_extract(p.value,'$.trigger'),json_extract(p.value,'$.table')) NOT IN (
            SELECT name,tbl_name FROM sqlite_master WHERE type='trigger')
      )`,
        [required],
      )
    ).rows;
    if (
      typeof row?.revision === 'number' &&
      Number.isSafeInteger(row.revision) &&
      typeof row.schema_version === 'number' &&
      Number.isSafeInteger(row.schema_version)
    )
      return { revision: row.revision, schema: row.schema_version };
  } catch {
    // Older databases and failed snapshots keep conservative refresh.
  }
}
