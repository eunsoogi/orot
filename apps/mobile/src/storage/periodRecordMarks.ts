import {
  localQueryTimestampKeyExpression,
  type SqlExecutor,
} from '@orot/storage';
import { healthPeriodDeletionGuards } from './healthPeriodContributorGuards';
import {
  indexedMarkerPeriodTables,
  markedPeriodRecord,
} from './markerPeriodContributors';
import {
  onlyDeletions,
  periodRecordMarks,
  periodResultOwners as owners,
  usedPeriodRecordChanged,
  type DeletionMark,
  type PeriodResultKind,
} from './periodRecordOwners';
import { periodRecordKinds } from './periodRemovalIndexes';
import { replaceTriggerDefinition } from './triggerDefinition';
import { ensureTypedDeletionMarkers } from './typedDeletionMarkers';
import {
  waitingPeriodReads,
  waitingPeriodVersions,
} from './conversationPeriodCutoff';
import { healthGeneration, wasInPeriod } from './periodPlacementHistory';

export { usedPeriodRecordChanged };

/** Trigger statement: close every result given to a voice call that names a
 * source which was edited or deleted. `where` is a condition on
 * `conversation_voice_delivery_sources`, by the alias `s` or by its name. */
export const closeCitingVoiceDeliveries = (where: string, alias: 's' | '') =>
  `INSERT INTO ${periodRecordMarks} (report_kind, report_id, closed)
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
  mark: PeriodResultKind | DeletionMark<PeriodResultKind> = kind,
) => {
  const owner = owners[kind];
  // A record imported after the save was added to the period, not used. A
  // rewrite of the same values moves the import time, so up to the last such
  // rewrite the import time cannot tell and the record counts as used.
  const used = `(${owner.through} IS NULL OR ${localQueryTimestampKeyExpression(`${row}.ingested_at`)} <=
      max(${owner.through}, coalesce((SELECT saved_key FROM ${periodRecordMarks} WHERE report_kind = 'rewritten'), '')))`;
  return `INSERT INTO ${periodRecordMarks} (report_kind, report_id, closed)
      SELECT DISTINCT '${mark}', ${owner.id('p')}, 1 FROM ${kind === 'waiting_answer' ? waitingPeriodReads : owner.periods} p
      LEFT JOIN ${periodRecordMarks} m ON m.report_kind = '${kind}' AND m.report_id = ${owner.id('p')}
      WHERE ${mark === kind ? 'coalesce(m.closed, 0) = 0' : `NOT ${usedPeriodRecordChanged(mark, owner.id('p'))}`} AND ${contributes(used)}
      ON CONFLICT (report_kind, report_id) DO UPDATE SET closed = 1;`;
};

/** The same for a record that is deleted, which also sets the mark of its own. */
const closeDeleted = (...args: Parameters<typeof close>) =>
  onlyDeletions(args[0])
    ? close(...args)
    : `${close(...args)}
      ${markDeleted(...args)}`;
const markDeleted = (...[kind, contributes, row]: Parameters<typeof close>) =>
  close(kind, contributes, row, onlyDeletions(kind) ? kind : `deleted:${kind}`);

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
  await tx.execute(`CREATE TABLE IF NOT EXISTS ${periodRecordMarks} (
    report_kind TEXT NOT NULL, report_id TEXT NOT NULL, saved_key TEXT,
    closed INTEGER NOT NULL DEFAULT 0 CHECK (closed IN (0, 1)),
    PRIMARY KEY (report_kind, report_id)) WITHOUT ROWID`);
  const now = localQueryTimestampKeyExpression(
    "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')",
  );
  const later = `ON CONFLICT (report_kind, report_id) DO UPDATE
      SET saved_key = max(coalesce(saved_key, ''), excluded.saved_key)`;
  const installSaved = (table: string, suffix = '') =>
    replaceTriggerDefinition(
      tx,
      `CREATE TRIGGER period_record_saved_${kind}${suffix} AFTER INSERT ON ${table} BEGIN
      INSERT INTO ${periodRecordMarks} (report_kind, report_id, saved_key)
      VALUES ('${kind}', ${owner.id('NEW')}, ${now}) ${later}; END`,
    );
  await installSaved(owner.periods);
  if (kind === 'waiting_answer')
    await installSaved(waitingPeriodVersions, '_versions');
  await replaceTriggerDefinition(
    tx,
    `CREATE TRIGGER period_record_result_removed_${kind} AFTER DELETE ON ${owner.results} BEGIN
      DELETE FROM ${periodRecordMarks} WHERE report_kind IN ('${kind}', 'deleted:${kind}') AND report_id = ${owner.result}; END`,
  );
  const records = Object.entries(healthPeriodDeletionGuards()).filter(
    ([table]) => present.has(table),
  );
  const membership = (
    table: string,
    row: string,
    condition: (record: string) => string,
  ) =>
    kind === 'waiting_answer'
      ? wasInPeriod(
          table,
          `${row}.id`,
          `(SELECT mutations FROM ${healthGeneration} WHERE singleton = 1)`,
          condition,
          row,
        )
      : condition(row);
  for (const [table, guard] of records) {
    const used = [
      kind,
      (time: string) =>
        membership(
          table,
          'OLD',
          record =>
            `(${guard.replaceAll('OLD.', `${record}.`)}) AND ${time.replaceAll('OLD.', `${record}.`)}`,
        ),
      'OLD',
    ] as const;
    await replaceTriggerDefinition(
      tx,
      `CREATE TRIGGER period_record_deleted_${kind}_${table} AFTER DELETE ON ${table} BEGIN
      ${closeDeleted(...used)} END`,
    );
    if (!onlyDeletions(kind))
      await replaceTriggerDefinition(
        tx,
        `CREATE TRIGGER period_record_edited_${kind}_${table} AFTER UPDATE ON ${table} WHEN ${edited} BEGIN
      ${close(...used)} END`,
      );
    await replaceTriggerDefinition(
      tx,
      `CREATE TRIGGER period_record_rewritten_${table} AFTER UPDATE ON ${table}
      WHEN OLD.ingested_at IS NOT NEW.ingested_at AND NOT ${edited} BEGIN
      INSERT INTO ${periodRecordMarks} (report_kind, report_id, saved_key)
      VALUES ('rewritten', '', ${localQueryTimestampKeyExpression('NEW.ingested_at')}) ${later}; END`,
    );
  }
  const symptom = records.find(([table]) => table === 'symptom_entries')?.[1];
  // The deletion of a symptom is fenced before its row is removed.
  if (symptom && present.has('legacy_symptom_deleted'))
    await replaceTriggerDefinition(
      tx,
      `CREATE TRIGGER period_record_symptom_fenced_${kind} AFTER INSERT ON legacy_symptom_deleted BEGIN
      ${closeDeleted(
        kind,
        used =>
          `EXISTS (SELECT 1 FROM symptom_entries h WHERE h.id = NEW.id
            AND ${membership(
              'symptom_entries',
              'h',
              record =>
                `(${symptom.replaceAll('OLD.', `${record}.`)}) AND ${used.replaceAll('h.', `${record}.`)}`,
            )})`,
        'h',
      )} END`,
    );
  if (!present.has('source_deletion_tombstones') || !records.length) return;
  // A deleted source also removes the records that name it, before or without
  // the deletion of their rows.
  await ensureTypedDeletionMarkers(tx);
  const indexed = await indexedMarkerPeriodTables(tx);
  const contributes =
    (marked: string, id: string) =>
    (used: string, guards = records) =>
      `(${guards
        .map(([table, guard]) =>
          markedPeriodRecord(
            table,
            id,
            marked,
            periodRecordKinds[table as keyof typeof periodRecordKinds],
            guards === records
              ? membership(
                  table,
                  'h',
                  record =>
                    `(${guard.replaceAll('OLD.', `${record}.`)}) AND ${used.replaceAll('h.', `${record}.`)}`,
                )
              : `(${guard.replaceAll('OLD.', 'h.')}) AND ${used}`,
            indexed.has(table),
          ),
        )
        .join(' OR ')})`;
  const named = "NOT GLOB 'generated-artifact:*'";
  await replaceTriggerDefinition(
    tx,
    `CREATE TRIGGER period_record_source_deleted_${kind} AFTER INSERT ON source_deletion_tombstones
    WHEN NEW.source_id ${named} BEGIN
    ${closeDeleted(kind, contributes('source_deletion_tombstones', 'NEW.source_id'), 'h')} END`,
  );
  // The first step of a deletion writes here. The second one can still fail, so
  // this only sets the mark that is read by restsOnDeletedRecord. The trigger
  // waits for the end of that step: many triggers of saved results can write to
  // this table, and SQLite would compile it for every save of a result.
  const first = 'agent_memory_removed_sources';
  if (!present.has(first)) return;
  const trigger = `period_record_source_marked_${kind}`;
  const installed = await tx.execute(
    "SELECT 1 FROM sqlite_master WHERE type = 'trigger' AND name = ?",
    [trigger],
  );
  await replaceTriggerDefinition(
    tx,
    `CREATE TRIGGER ${trigger} AFTER DELETE ON typed_deletion_write_context
    WHEN OLD.marker_table = '${first}' AND OLD.source_id ${named} BEGIN
    ${markDeleted(kind, contributes(first, 'OLD.source_id'), 'h')} END`,
  );
  if (installed.rows.length) return;
  // Deletions that stopped before this build still have their records.
  const all = records.map(([table]) => [table, '1'] as [string, string]);
  for (const table of [first, 'source_deletion_tombstones']) {
    const { rows: stopped } = await tx.execute(
      `SELECT x.source_id AS id FROM ${table} x WHERE x.source_id ${named}
        AND EXISTS (SELECT 1 FROM ${owner.periods}) AND ${contributes(table, 'x.source_id')('1', all)}`,
    );
    for (const { id } of stopped)
      await tx.execute(
        markDeleted(kind, contributes(table, '?1'), 'h').replace(/;$/u, ''),
        [String(id)],
      );
  }
}
