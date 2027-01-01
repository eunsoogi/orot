import {
  localQueryTimestampKeyExpression,
  STORAGE_TABLES,
  type SqlDatabase,
  type SqlExecutor,
} from '@orot/storage';
import type { AnswerReads } from '../aiFeatures/integration/answerReads';
import { conversationPeriods } from './conversationPeriodCutoff';
import { tablesIn } from './deletableRecords';
import { healthPeriodDeletionGuards } from './healthPeriodContributorGuards';
import { markedPeriodRecord } from './markerPeriodContributors';
import { periodRecordMarks } from './periodRecordOwners';
import { periodRecordKinds } from './periodRemovalIndexes';
import { replaceTriggerDefinitions } from './triggerDefinition';
import { deletionMarks } from './typedDeletionMarkers';
import {
  healthGeneration as generation,
  installPeriodPlacementHistory,
  mutationAtWrite,
  periodPlacement as placed,
  priorPlacementKey,
  periodPlacementHistory,
  prunePeriodPlacementHistory,
  wasInPeriod,
} from './periodPlacementHistory';

export const deletions = 'recent_record_deletions';
/** More than one sync removes. A read before the oldest row is not known. */
const kept = 20_000;
const guards = Object.entries(healthPeriodDeletionGuards());
const guardedTables = (present: ReadonlySet<string>) =>
  guards.map(([table]) => table).filter(table => present.has(table));
const next = `(SELECT deletions + 1 FROM ${generation} WHERE singleton = 1)`;

const columns =
  'generation, record_table, effective_at, ingested_at, place, record_id, mutation';

/** Every step of the shared deletion count since this start of the app, with
 * the place of the record. So an answer or a question can tell whether a record
 * that it read is gone, and a deletion of any other record changes nothing. A
 * trigger before the event reads the count before the event raises it. */
export async function setupRecentDeletions(
  tx: SqlExecutor,
  present: ReadonlySet<string>,
) {
  await tx.execute(
    `CREATE TABLE IF NOT EXISTS ${deletions} (generation INTEGER NOT NULL, record_table TEXT, effective_at TEXT, ingested_at TEXT, place TEXT, request_id TEXT, record_id TEXT, mutation INTEGER)`,
  );
  if (!present.has(generation)) return;
  const tables = guardedTables(present);
  await installPeriodPlacementHistory(tx, tables, deletions);
  const watch = (name: string, event: string, body: string, when = '') =>
    `CREATE TRIGGER recent_deletion_${name} BEFORE ${event}${when && ` WHEN ${when}`} BEGIN
      INSERT INTO ${deletions} (${columns}) ${body}; END`;
  // A mark hides the record that it names before its row is deleted.
  const marked = (id: string, kind?: string) =>
    `SELECT ${next}, h.* FROM (SELECT 1) LEFT JOIN (${Object.values(
      STORAGE_TABLES,
    )
      .map(({ table }) => table)
      .filter(
        table =>
          present.has(table) &&
          (kind ? guards.some(([name]) => name === table) : isSymptom(table)),
      )
      .map(
        table =>
          `SELECT '${table}', r.effective_at, r.ingested_at, ${placed('r')}, ${priorPlacementKey(`'${table}'`, 'r.id')}, ${mutationAtWrite} FROM ${table} r WHERE r.id = ${id}${kind ? ` AND ${kind} = '${kindOf(table)}'` : ''}`,
      )
      .join(' UNION ALL ')}) h`;
  await replaceTriggerDefinitions(tx, [
    `CREATE TRIGGER recent_deletions_kept AFTER INSERT ON ${deletions} WHEN NEW.rowid % 1000 = 0 BEGIN
      DELETE FROM ${deletions} WHERE rowid <= NEW.rowid - ${kept};
      ${prunePeriodPlacementHistory(deletions, tables)} END`,
    ...guards
      .filter(([table]) => present.has(table))
      .map(([table]) =>
        watch(
          table,
          `DELETE ON ${table}`,
          `VALUES (${next}, '${table}', OLD.effective_at, OLD.ingested_at, ${placed('OLD')}, ${priorPlacementKey(`'${table}'`, 'OLD.id')}, ${mutationAtWrite})`,
        ),
      ),
    // No answer reads an appointment through a period.
    ...(present.has('appointments')
      ? [
          watch(
            'appointments',
            'DELETE ON appointments',
            `VALUES (${next}, 'appointments', NULL, NULL, NULL, NULL, NULL)`,
          ),
        ]
      : []),
    ...(present.has('legacy_symptom_deleted')
      ? [
          watch(
            'symptom_fenced',
            'INSERT ON legacy_symptom_deleted',
            marked('NEW.id'),
          ),
        ]
      : []),
    ...(present.has('transcript_artifact_staleness')
      ? ['INSERT', 'UPDATE'].map(event =>
          watch(
            `outdated_${event.toLowerCase()}`,
            `${event} ON transcript_artifact_staleness`,
            marked('NEW.artifact_id', 'NEW.artifact_kind'),
          ),
        )
      : []),
    // A deleted source hides the records that name it. Which ones is looked up
    // by its mark, until their rows go one by one.
    ...deletionMarks
      .filter(table => present.has(table))
      .map(table =>
        watch(
          `marked_${table}`,
          `INSERT ON ${table}`,
          `VALUES (${next}, '${table}', NULL, NULL, NEW.source_id, NULL, ${mutationAtWrite})`,
          "NEW.source_id NOT GLOB 'generated-artifact:*'",
        ),
      ),
  ]);
}

/** Every answer before this start of the app is settled: it ended, was closed,
 * or waits with a list of what it read. So the rows go, and one that has no
 * record says up to where that holds. Without a deletion this writes nothing. */
export async function forgetRecentDeletions(database: SqlDatabase) {
  const present = await tablesIn(database);
  if (!present.has(deletions) || !present.has(generation)) return;
  const settled = `SELECT deletions, '' FROM ${generation} WHERE deletions > 0`;
  const { rows } = await database.execute(
    `SELECT 1 FROM (SELECT generation, request_id FROM ${deletions} EXCEPT ${settled})
      UNION ALL SELECT 1 FROM (${settled} EXCEPT SELECT generation, request_id FROM ${deletions}) LIMIT 1`,
  );
  if (!rows.length) return;
  await database.transaction(async tx => {
    await tx.execute(`DELETE FROM ${deletions}`);
    if (present.has(periodPlacementHistory))
      await tx.execute(
        prunePeriodPlacementHistory(deletions, guardedTables(present)),
      );
    await tx.execute(
      `INSERT INTO ${deletions} (generation, request_id) ${settled}`,
    );
  });
}
const isSymptom = (table: string) => table === 'symptom_entries';
const kindOf = (table: string) =>
  Object.entries(STORAGE_TABLES).find(([, value]) => value.table === table)![0];

/** Trigger statement: this waiting answer runs again. The deletions until now
 * did not concern it, or it could not have continued. */
export const checkedUntilNow = (
  present: ReadonlySet<string>,
  id: string,
  known: string,
) =>
  present.has(generation)
    ? `INSERT INTO ${deletions} (generation, request_id)
      SELECT deletions, ${id} FROM ${generation} WHERE singleton = 1 AND ${known};`
    : '';

/** SQL condition: the period `p` was read after this record was imported. */
export const readBefore = (record: string) =>
  `(p.cutoff IS NULL OR ${localQueryTimestampKeyExpression(`${record}.ingested_at`)} <= max(p.cutoff, coalesce(
            (SELECT saved_key FROM ${periodRecordMarks} WHERE report_kind = 'rewritten'), '')))`;

/** Whether a record in one of these periods was deleted after it was read:
 * `unknown` when a deletion was not seen here and may have been one of them. An
 * answer is asked only about what came after this start of the app, or after it
 * waited and ran again. */
export async function periodRecordDeleted(
  tx: SqlExecutor,
  periods: AnswerReads['periods'],
  now: number,
  requestId?: string,
): Promise<boolean | 'unknown'> {
  const checked = Number(
    (
      await tx.execute(
        `SELECT coalesce(max(generation), 0) AS checked FROM ${deletions} WHERE ?1 IS NOT NULL AND request_id IN ('', ?1)`,
        [requestId ?? null],
      )
    ).rows[0]!.checked,
  );
  const read = periods.flatMap(
    ({ scope, measurementKinds, deletionGeneration, mutationGeneration }) =>
      conversationPeriods(scope, measurementKinds).map(period => ({
        ...period,
        mutationGeneration,
        since: Math.max(deletionGeneration, checked),
      })),
  );
  const first = Math.min(...read.map(({ since }) => since));
  if (first === now) return false;
  const period = `(SELECT json_extract(value, '$.topic') AS topic, json_extract(value, '$.from') AS from_key,
          json_extract(value, '$.to') AS to_key, json_extract(value, '$.cutoff') AS cutoff,
          json_extract(value, '$.since') AS since,
          json_extract(value, '$.mutationGeneration') AS read_mutation FROM json_each(?1)) p`;
  const { rows } = await tx.execute(
    `SELECT (SELECT count(DISTINCT generation) FROM ${deletions}
        WHERE request_id IS NULL AND generation > ?2 AND generation <= ?3) AS seen,
      (SELECT json_group_array(DISTINCT record_table) FROM ${deletions}
        WHERE generation > ?2 AND record_table IN (${deletionMarks.map(table => `'${table}'`).join(', ')})) AS marks,
      EXISTS (SELECT 1 FROM ${period}
        JOIN (SELECT generation, record_table, effective_at, ingested_at, place AS payload_json, record_id, mutation
          FROM ${deletions} WHERE request_id IS NULL) d ON d.generation > p.since
        WHERE (${guards
          .map(
            ([table, guard]) =>
              `(d.record_table = '${table}' AND ${wasInPeriod(
                table,
                'd.record_id',
                'd.mutation',
                record =>
                  `(${guard.replaceAll('OLD.', `${record}.`)}) AND ${readBefore(record)}`,
                'd',
              )})`,
          )
          .join(' OR ')})) AS lost`,
    [JSON.stringify(read), first, now],
  );
  if (rows[0]!.lost === 1) return true;
  for (const mark of JSON.parse(String(rows[0]!.marks)) as string[])
    for (const [table, guard] of guards) {
      const hidden = await tx.execute(
        `SELECT 1 FROM ${period} JOIN ${deletions} d ON d.record_table = '${mark}' AND d.generation > p.since
          WHERE ${markedPeriodRecord(
            ...([table, 'd.place', mark] as const),
            periodRecordKinds[table as keyof typeof periodRecordKinds],
            wasInPeriod(
              table,
              'h.id',
              'd.mutation',
              record =>
                `(${guard.replaceAll('OLD.', `${record}.`)}) AND ${readBefore(record)}`,
              'h',
            ),
            false,
          )} LIMIT 1`,
        [JSON.stringify(read)],
      );
      if (hidden.rows.length) return true;
    }
  return rows[0]!.seen === now - first ? false : 'unknown';
}
