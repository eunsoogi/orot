import {
  localQueryTimestampKeyExpression,
  STORAGE_TABLES,
  type SqlExecutor,
} from '@orot/storage';
import type { AnswerReads } from '../aiFeatures/integration/answerReads';
import { readHealthContextGeneration } from '../healthEvidence/healthContext/generation';
import { conversationPeriods } from './conversationPeriodCutoff';
import { healthPeriodDeletionGuards } from './healthPeriodContributorGuards';
import { periodRecordMarks } from './periodRecordOwners';
import { replaceTriggerDefinitions } from './triggerDefinition';

const deletions = 'conversation_running_deletions';
const generation = 'health_context_generation';
// The first condition lets SQLite use the index of the open requests.
const running =
  "SELECT 1 FROM conversation_requests WHERE status IN ('active', 'interrupted') AND status = 'active'";
const guards = Object.entries(healthPeriodDeletionGuards());
const next = `(SELECT deletions + 1 FROM ${generation} WHERE singleton = 1)`;

/** Only what decides which period a record belongs to: no value and no text. */
const placed = (row: string) => {
  const at = (path: string) => `${row}.payload_json, '$.${path}'`;
  const same = (path: string) => `json_extract(${at(path)})`;
  return `json_object('observationKind', ${same('observationKind')}, 'concept', ${same('concept')},
        'startedAt', ${same('startedAt')}, 'endedAt', ${same('endedAt')},
        'value', json_object('kind', ${same('value.kind')},
          'amount', CASE WHEN json_type(${at('value.amount')}) IN ('integer', 'real') THEN 0 END,
          'unit', CASE json_type(${at('value.unit')}) WHEN 'text' THEN '' END))`;
};
const columns = 'generation, record_table, effective_at, ingested_at, place';

/** Every step of the shared deletion count while an answer runs, with the place
 * of the record. The rows go as soon as no answer runs. A trigger before the
 * event reads the count before the event raises it. */
export async function setupDeletionsDuringAnswer(
  tx: SqlExecutor,
  present: ReadonlySet<string>,
) {
  await tx.execute(
    `CREATE TABLE IF NOT EXISTS ${deletions} (generation INTEGER NOT NULL, record_table TEXT, effective_at TEXT, ingested_at TEXT, place TEXT, request_id TEXT)`,
  );
  if (!present.has(generation)) return;
  const watch = (name: string, event: string, body: string) =>
    `CREATE TRIGGER running_answer_${name} BEFORE ${event} WHEN EXISTS (${running}) BEGIN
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
          `SELECT '${table}', r.effective_at, r.ingested_at, ${placed('r')} FROM ${table} r WHERE r.id = ${id}${kind ? ` AND ${kind} = '${kindOf(table)}'` : ''}`,
      )
      .join(' UNION ALL ')}) h`;
  await replaceTriggerDefinitions(tx, [
    ...guards
      .filter(([table]) => present.has(table))
      .map(([table]) =>
        watch(
          `deleted_${table}`,
          `DELETE ON ${table}`,
          `VALUES (${next}, '${table}', OLD.effective_at, OLD.ingested_at, ${placed('OLD')})`,
        ),
      ),
    // No answer reads an appointment through a period.
    ...(present.has('appointments')
      ? [
          watch(
            'deleted_appointments',
            'DELETE ON appointments',
            `VALUES (${next}, 'appointments', NULL, NULL, NULL)`,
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
    ...['UPDATE OF status', 'DELETE'].map(
      event => `CREATE TRIGGER running_answers_ended_${event.slice(0, 6).toLowerCase()} AFTER ${event} ON conversation_requests
      WHEN OLD.status = 'active' AND NOT EXISTS (${running}) BEGIN
      DELETE FROM ${deletions}; END`,
    ),
  ]);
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

/** Whether a record in a period that the running answer read was deleted since
 * it read the period. A deletion that was not seen here counts as one. */
export async function readPeriodLostRecord(
  tx: SqlExecutor,
  requestId: string,
  periods: AnswerReads['periods'],
): Promise<boolean> {
  if (!periods.length) return false;
  const { deletionGeneration: now } = await readHealthContextGeneration(tx);
  const checked = Number(
    (
      await tx.execute(
        `SELECT coalesce(max(generation), 0) AS checked FROM ${deletions} WHERE request_id = ?`,
        [requestId],
      )
    ).rows[0]!.checked,
  );
  const read = periods.flatMap(
    ({ scope, measurementKinds, deletionGeneration }) =>
      conversationPeriods(scope, measurementKinds).map(period => ({
        ...period,
        since: Math.max(deletionGeneration, checked),
      })),
  );
  const first = Math.min(...read.map(({ since }) => since));
  if (first === now) return false;
  const { rows } = await tx.execute(
    `SELECT (SELECT count(DISTINCT generation) FROM ${deletions}
        WHERE request_id IS NULL AND generation > ?2 AND generation <= ?3) AS seen,
      EXISTS (SELECT 1 FROM (SELECT json_extract(value, '$.topic') AS topic, json_extract(value, '$.from') AS from_key,
          json_extract(value, '$.to') AS to_key, json_extract(value, '$.cutoff') AS cutoff,
          json_extract(value, '$.since') AS since FROM json_each(?1)) p
        JOIN (SELECT generation, record_table, effective_at, ingested_at, place AS payload_json
          FROM ${deletions} WHERE request_id IS NULL) d ON d.generation > p.since
        WHERE ${readBefore('d')}
          AND (${guards
            .map(
              ([table, guard]) =>
                `(d.record_table = '${table}' AND (${guard.replaceAll('OLD.', 'd.')}))`,
            )
            .join(' OR ')})) AS lost`,
    [JSON.stringify(read), first, now],
  );
  return rows[0]!.lost === 1 || rows[0]!.seen !== now - first;
}
