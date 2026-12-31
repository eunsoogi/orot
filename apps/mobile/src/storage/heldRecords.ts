import type { SqlDatabase } from '@orot/storage';
import type { AnswerReads } from '../aiFeatures/integration/answerReads';
import { exactMemoryMarker } from './agentMemoryDeletionMarkers';
import { conversationPeriods } from './conversationPeriodCutoff';
import {
  recordGone,
  recordTables,
  storedId,
  tablesIn,
} from './deletableRecords';
import { readBefore } from './deletionsDuringAnswer';
import { healthPeriodDeletionGuards } from './healthPeriodContributorGuards';
import { hasPeriodRecordMarks } from './periodRecordOwners';
import { recordMarkedDeleted } from './typedDeletionMarkers';

export type HoldRecords = (
  reads: AnswerReads,
) => Promise<() => Promise<boolean>>;

const goneIn = (present: ReadonlySet<string>) =>
  recordGone(present, (id, kind) => {
    // An edited source also marks the memory that rests on it.
    if (kind === "'reviewed_memory'")
      return `EXISTS (SELECT 1 FROM typed_deletion_markers WHERE ${exactMemoryMarker} AND source_id = ${id})`;
    const marked = recordMarkedDeleted(id, kind);
    return kind === "'symptom_entry'" && present.has('legacy_symptom_deleted')
      ? `${marked} OR EXISTS (SELECT 1 FROM legacy_symptom_deleted fenced WHERE fenced.id = ${id})`
      : marked;
  });

const period = `(SELECT json_extract(value, '$.topic') AS topic, json_extract(value, '$.from') AS from_key,
        json_extract(value, '$.to') AS to_key, json_extract(value, '$.cutoff') AS cutoff FROM json_each(?2))`;

/** The records among these reads that are stored now, with every record that is
 * in one of the periods. The result tells whether one of them was deleted since.
 * An edited record stays, also when it leaves its period. */
export async function holdRecords(
  database: SqlDatabase,
  { records, periods }: AnswerReads,
): ReturnType<HoldRecords> {
  const present = await tablesIn(database);
  const gone = goneIn(present);
  const inPeriod =
    periods.length && (await hasPeriodRecordMarks(database))
      ? Object.entries(healthPeriodDeletionGuards())
          .filter(([table]) => present.has(table))
          .map(
            ([table, guard]) => `UNION
      SELECT '${recordTables[table]![0]}', ${storedId(table, 'r')} FROM ${table} r JOIN ${period} p
        ON ${readBefore('r')} AND (${guard.replaceAll('OLD.', 'r.')})`,
          )
      : [];
  const { rows } = await database.execute(
    `SELECT kind, id FROM (
      SELECT json_extract(value, '$[0]') AS kind, json_extract(value, '$[1]') AS id FROM json_each(?1)
      ${inPeriod.join('\n      ')}) read WHERE NOT ${gone}`,
    [
      JSON.stringify(records),
      ...(inPeriod.length
        ? [
            JSON.stringify(
              periods.flatMap(({ scope, measurementKinds }) =>
                conversationPeriods(scope, measurementKinds),
              ),
            ),
          ]
        : []),
    ],
  );
  if (!rows.length) return async () => false;
  const held = JSON.stringify(rows.map(({ kind, id }) => [kind, id]));
  return async () =>
    (
      await database.execute(
        `SELECT 1 FROM (SELECT json_extract(value, '$[0]') AS kind, json_extract(value, '$[1]') AS id FROM json_each(?)) read
          WHERE ${gone} LIMIT 1`,
        [held],
      )
    ).rows.length > 0;
}
