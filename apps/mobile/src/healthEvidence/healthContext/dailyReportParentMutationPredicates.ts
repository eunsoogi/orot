import {
  STORAGE_TABLES,
  everyRecordMarkedDeleted,
  type RecordKind,
} from '@orot/storage';
import type {
  ScopedRowPredicate,
  ScopedSqlPredicate,
} from './scopedMutationSql';
import { scopedRowPredicate, scopedPriorEventRows } from './scopedMutationSql';
import {
  countOnlyDailyPredicate,
  guardedDailyPredicate,
} from './dailyReportMutationRulePredicates';

function idPredicate(
  table: string,
  ids: readonly string[],
  recordKind?: RecordKind,
): ScopedRowPredicate {
  const matches: ScopedSqlPredicate = (alias, bind) =>
    `${alias}.id IN (SELECT value FROM json_each(${bind(0)}))`;
  return {
    table,
    recordKind,
    matches,
    potential: matches,
    parameters: [JSON.stringify(ids)],
  };
}

/** Each requested parent is classified independently. A key A to B move
 * changes that authority even when both identities belong to the set. */
function identityCount(
  row: ScopedRowPredicate,
  identity: (alias: string) => string,
) {
  return {
    ...countOnlyDailyPredicate(row),
    updates: (old: string, next: string, bind: (index: number) => string) =>
      `(${identity(old)} IS NOT ${identity(next)}) AND
        (coalesce((${row.matches(old, bind)}),1) OR coalesce((${row.matches(next, bind)}),1))`,
  };
}

/** Evaluate the real parent deletion classifier before/after removing only
 * the marker event row. The stock unqualified table references resolve to
 * the local CTE in the hypothetical read; all other marks/record identities
 * remain exactly the same. An absent base or unrelated typed mark cannot
 * change a parent class merely because its source ID matches. */
function parentMarkerPredicate(
  table:
    | 'source_deletion_tombstones'
    | 'agent_memory_removed_sources'
    | 'typed_deletion_markers',
  parents: readonly string[],
) {
  const typed = table === 'typed_deletion_markers';
  const columns = typed ? ['marker_table', 'source_id', 'kind'] : ['source_id'];
  const prior = (oldAlias: string, newAlias?: string) =>
    scopedPriorEventRows({
      table,
      columns,
      keys: columns,
      oldAlias,
      newAlias,
      affected: actual =>
        `${actual}.source_id IS ${oldAlias}.source_id${newAlias ? ' OR ' + actual + '.source_id IS ' + newAlias + '.source_id' : ''}`,
    });
  const changed = (alias: string, previous: string) => {
    const deleted = everyRecordMarkedDeleted(alias + '.source_id');
    return `(${deleted}) <> (WITH ${table} AS (${previous}) SELECT ${deleted})`;
  };
  const row = scopedRowPredicate({
    table,
    columns,
    parameters: [JSON.stringify(parents)],
    query(source) {
      return `SELECT 1 FROM ${source} event
        WHERE event.source_id IN (SELECT value FROM json_each(?))
          AND (${changed('event', prior('event'))})`;
    },
  });
  return {
    ...row,
    updates: (old: string, next: string, bind: (index: number) => string) => {
      const previous = prior(old, next);
      const changes = (alias: string) =>
        `(${alias}.source_id IN (SELECT value FROM json_each(${bind(0)})) AND (${changed(alias, previous)}))`;
      return `(${changes(old)}) OR (${changes(next)})`;
    },
  };
}

/** Every retained typed identity matters even if the row is later hidden.
 * Missing provenance identities additionally depend on existence in each
 * canonical kind, manual history for deletion retirement, source kind and
 * transcript family admission. No parent body is part of this classifier. */
export function dailyIdentityPredicates(
  retained: readonly { kind: RecordKind; id: string }[],
  parents: readonly string[],
): ScopedRowPredicate[] {
  const result: ScopedRowPredicate[] = [];
  const id = (alias: string) => alias + '.id';
  for (const kind of Object.keys(STORAGE_TABLES) as RecordKind[]) {
    const table = STORAGE_TABLES[kind].table;
    const ids = [
      ...new Set(retained.filter(row => row.kind === kind).map(row => row.id)),
    ];
    if (ids.length) result.push(idPredicate(table, ids, kind));
    if (parents.length)
      result.push(identityCount(idPredicate(table, parents), id));
  }
  if (!parents.length) return result;
  result.push(
    identityCount(idPredicate('manual_history_entries', parents), id),
  );
  const source = idPredicate('source_records', parents);
  const isAudio: ScopedSqlPredicate = guardedDailyPredicate(
    (alias, bind) =>
      `(${source.matches(alias, bind)}) AND json_extract(${alias}.payload_json, '$.sourceKind') = 'audio_recording'`,
  );
  result.push(
    identityCount({ ...source, matches: isAudio, potential: isAudio }, id),
  );
  const transcript = (alias: string) =>
    `json_extract(${alias}.payload_json, '$.transcriptId')`;
  const family: ScopedSqlPredicate = guardedDailyPredicate(
    (alias, bind) =>
      `${transcript(alias)} IN (SELECT value FROM json_each(${bind(0)}))
      AND NOT EXISTS (SELECT 1 FROM main.transcript_segments other
        WHERE json_extract(other.payload_json, '$.transcriptId') = ${transcript(alias)}
          AND other.id <> ${alias}.id)`,
  );
  result.push(
    identityCount(
      {
        table: 'transcript_segments',
        parameters: [JSON.stringify(parents)],
        matches: family,
        potential: family,
      },
      transcript,
    ),
  );
  for (const table of [
    'source_deletion_tombstones',
    'agent_memory_removed_sources',
    'typed_deletion_markers',
  ] as const)
    result.push(parentMarkerPredicate(table, parents));
  return result;
}
