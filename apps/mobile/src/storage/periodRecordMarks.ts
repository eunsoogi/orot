import {
  localQueryTimestampKeyExpression,
  type SqlExecutor,
} from '@orot/storage';
import { healthPeriodDeletionGuards } from './healthPeriodContributorGuards';
import {
  indexedMarkerPeriodTables,
  markerPeriodContributorMatches,
} from './markerPeriodContributors';
import { periodRecordKinds } from './periodRemovalIndexes';
import { replaceTriggerDefinition } from './triggerDefinition';
import { ensureTypedDeletionMarkers } from './typedDeletionMarkers';

const marks = 'saved_period_record_marks';

/** The saved results that cite a health period. `through` is the last import
 * time of a record that the result can have used, or NULL when that is not
 * known: a result of an earlier build has no saved time. */
const owners = {
  generated_conversation: {
    periods: 'conversation_artifact_periods',
    id: (row: string) => `${row}.artifact_id`,
    results: 'conversation_artifacts',
    result: 'OLD.id',
    through: 'coalesce(p.data_available_through_key, m.saved_key)',
  },
  generated_summary: {
    periods: 'symptom_summary_periods',
    id: (row: string) => `${row}.summary_id`,
    results: 'symptom_summary_runs',
    result: 'OLD.id',
    through: 'm.saved_key',
  },
  generated_research: {
    periods: 'research_artifact_periods',
    // Citations name a research row by this prefix and its integer ID.
    id: (row: string) => `'research-' || ${row}.artifact_id`,
    results: 'research_artifacts',
    result: "'research-' || OLD.id",
    through: 'm.saved_key',
  },
  // What one read gave to a voice call. Its mark also says that a record or
  // memory it names was edited or deleted (see closeCitingVoiceDeliveries).
  voice_delivery: {
    periods: 'conversation_voice_delivery_periods',
    id: (row: string) => `${row}.artifact_id`,
    results: 'conversation_voice_deliveries',
    result: 'OLD.id',
    through: 'coalesce(p.data_available_through_key, m.saved_key)',
  },
  // A saved memory cites a period through its visit questions. Here closed
  // means withdrawn for good (see savedMemorySourceChanges).
  reviewed_memory: {
    periods: 'saved_memory_periods',
    id: (row: string) => `${row}.memory_id`,
    results: 'agent_memory_records',
    result: 'OLD.id',
    through: 'coalesce(p.data_available_through_key, m.saved_key)',
  },
} as const;
type PeriodResultKind = keyof typeof owners;

/** SQL condition: a record that this result used in a cited health period was
 * edited to another value or deleted. It closes the result to models only. */
export const usedPeriodRecordChanged = (kind: PeriodResultKind, id: string) =>
  `EXISTS (SELECT 1 FROM ${marks} used
    WHERE used.report_kind = '${kind}' AND used.report_id = ${id} AND used.closed = 1)`;

/** Trigger statement: close every result given to a voice call that names a
 * source which was edited or deleted. `where` is a condition on
 * `conversation_voice_delivery_sources`, by the alias `s` or by its name. */
export const closeCitingVoiceDeliveries = (where: string, alias: 's' | '') =>
  `INSERT INTO ${marks} (report_kind, report_id, closed)
      SELECT DISTINCT 'voice_delivery', artifact_id, 1 FROM conversation_voice_delivery_sources ${alias} WHERE (${where})
      ON CONFLICT (report_kind, report_id) DO UPDATE SET closed = 1;`;

/** What an answer can have used of a record: all of it but the import time, the
 * source description and the review. A sync that only adds a field, such as
 * heart-rate statistics, leaves every earlier value in place. */
const values = (row: string) =>
  `SELECT fullkey, type, atom FROM json_tree(json_remove(${row}.payload_json, '$.ingestedAt', '$.provenance', '$.reviewState'))`;
const edited = `(OLD.id IS NOT NEW.id OR OLD.effective_at IS NOT NEW.effective_at
    OR (OLD.payload_json IS NOT NEW.payload_json AND EXISTS (${values('OLD')} EXCEPT ${values('NEW')})))`;

/** Trigger statement: close every result that used the record `row`, which
 * `contributes` (an SQL condition on the period `p`) finds in its period. */
const close = (
  kind: PeriodResultKind,
  contributes: (used: string) => string,
  row: string,
) => {
  const owner = owners[kind];
  // A record imported after the save was added to the period, not used. A
  // rewrite of the same values moves the import time, so up to the last such
  // rewrite the import time cannot tell and the record counts as used.
  const used = `(${owner.through} IS NULL OR ${localQueryTimestampKeyExpression(`${row}.ingested_at`)} <=
      max(${owner.through}, coalesce((SELECT saved_key FROM ${marks} WHERE report_kind = 'rewritten'), '')))`;
  return `INSERT INTO ${marks} (report_kind, report_id, closed)
      SELECT DISTINCT '${kind}', ${owner.id('p')}, 1 FROM ${owner.periods} p
      LEFT JOIN ${marks} m ON m.report_kind = '${kind}' AND m.report_id = ${owner.id('p')}
      WHERE coalesce(m.closed, 0) = 0 AND ${contributes(used)}
      ON CONFLICT (report_kind, report_id) DO UPDATE SET closed = 1;`;
};

/** Close the results of one catalog that used a health record in a period, once
 * that record is edited to another value or deleted (#4624). Saved results and
 * what the screen shows stay as they are (#3142): only the check for models
 * reads these marks. An added record, or the same value synced again, marks
 * nothing. The marks hold no health value and no record ID. */
export async function setupPeriodRecordMarks(
  tx: SqlExecutor,
  kind: PeriodResultKind,
) {
  const owner = owners[kind];
  const { rows } = await tx.execute(
    "SELECT name FROM sqlite_master WHERE type = 'table'",
  );
  const present = new Set(rows.map(row => row.name));
  if (!present.has(owner.periods) || !present.has(owner.results)) return;
  await tx.execute(`CREATE TABLE IF NOT EXISTS ${marks} (
    report_kind TEXT NOT NULL, report_id TEXT NOT NULL, saved_key TEXT,
    closed INTEGER NOT NULL DEFAULT 0 CHECK (closed IN (0, 1)),
    PRIMARY KEY (report_kind, report_id)) WITHOUT ROWID`);
  const now = localQueryTimestampKeyExpression(
    "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')",
  );
  const later = `ON CONFLICT (report_kind, report_id) DO UPDATE
      SET saved_key = max(coalesce(saved_key, ''), excluded.saved_key)`;
  await replaceTriggerDefinition(
    tx,
    `CREATE TRIGGER period_record_saved_${kind} AFTER INSERT ON ${owner.periods} BEGIN
      INSERT INTO ${marks} (report_kind, report_id, saved_key)
      VALUES ('${kind}', ${owner.id('NEW')}, ${now}) ${later}; END`,
  );
  await replaceTriggerDefinition(
    tx,
    `CREATE TRIGGER period_record_result_removed_${kind} AFTER DELETE ON ${owner.results} BEGIN
      DELETE FROM ${marks} WHERE report_kind = '${kind}' AND report_id = ${owner.result}; END`,
  );
  const records = Object.entries(healthPeriodDeletionGuards()).filter(
    ([table]) => present.has(table),
  );
  for (const [table, guard] of records) {
    const statement = close(kind, used => `(${guard}) AND ${used}`, 'OLD');
    await replaceTriggerDefinition(
      tx,
      `CREATE TRIGGER period_record_deleted_${kind}_${table} AFTER DELETE ON ${table} BEGIN
      ${statement} END`,
    );
    await replaceTriggerDefinition(
      tx,
      `CREATE TRIGGER period_record_edited_${kind}_${table} AFTER UPDATE ON ${table} WHEN ${edited} BEGIN
      ${statement} END`,
    );
    await replaceTriggerDefinition(
      tx,
      `CREATE TRIGGER period_record_rewritten_${table} AFTER UPDATE ON ${table}
      WHEN OLD.ingested_at IS NOT NEW.ingested_at AND NOT ${edited} BEGIN
      INSERT INTO ${marks} (report_kind, report_id, saved_key)
      VALUES ('rewritten', '', ${localQueryTimestampKeyExpression('NEW.ingested_at')}) ${later}; END`,
    );
  }
  const symptom = records.find(([table]) => table === 'symptom_entries')?.[1];
  // The deletion of a symptom is fenced before its row is removed.
  if (symptom && present.has('legacy_symptom_deleted'))
    await replaceTriggerDefinition(
      tx,
      `CREATE TRIGGER period_record_symptom_fenced_${kind} AFTER INSERT ON legacy_symptom_deleted BEGIN
      ${close(
        kind,
        used =>
          `EXISTS (SELECT 1 FROM symptom_entries h WHERE h.id = NEW.id
            AND (${symptom.replaceAll('OLD.', 'h.')}) AND ${used})`,
        'h',
      )} END`,
    );
  if (!present.has('source_deletion_tombstones') || !records.length) return;
  // A deleted source also removes the records that name it, before or without
  // the deletion of their rows.
  await ensureTypedDeletionMarkers(tx);
  const indexed = await indexedMarkerPeriodTables(tx);
  await replaceTriggerDefinition(
    tx,
    `CREATE TRIGGER period_record_source_deleted_${kind} AFTER INSERT ON source_deletion_tombstones
    WHEN NEW.source_id NOT GLOB 'generated-artifact:*' BEGIN
    ${close(
      kind,
      used =>
        `(${records
          .map(([table, guard]) =>
            markerPeriodContributorMatches(
              table,
              'NEW.source_id',
              'source_deletion_tombstones',
              periodRecordKinds[table as keyof typeof periodRecordKinds],
              `(${guard.replaceAll('OLD.', 'h.')}) AND ${used}`,
              indexed.has(table),
            ),
          )
          .join(' OR ')})`,
      'h',
    )} END`,
  );
}
