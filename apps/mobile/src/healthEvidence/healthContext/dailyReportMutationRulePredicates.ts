import { STORAGE_TABLES, type SqlValue } from '@orot/storage';
import { currentEvidenceCondition } from '../evidenceCandidateScope';
import type { EvidenceCandidateScope } from '../evidenceCandidateScope';
import {
  dailyEventCohort,
  type DailyReadMembership,
} from './dailyReportSourceMembership';
import {
  scopedRowPredicate,
  scopedPriorEventRows,
  scopedRecordColumns,
  bindScopedSqlParameters,
  type ScopedMutationScalar,
  type ScopedRowPredicate,
  type ScopedSqlPredicate,
} from './scopedMutationSql';

export function scopeScalars(
  values: readonly SqlValue[],
): ScopedMutationScalar[] {
  return values.map(value => {
    if (
      value === null ||
      typeof value === 'string' ||
      typeof value === 'boolean' ||
      (typeof value === 'number' && Number.isFinite(value))
    )
      return value;
    throw new Error('Daily scope metadata is unavailable.');
  });
}

/** Unknown row shape does not prove outside membership. JSON contents are
 * evaluated only by SQLite against the event's own row, never copied out. */
export function guardedDailyPredicate(
  predicate: ScopedSqlPredicate,
): ScopedSqlPredicate {
  return (alias, bind) => `CASE WHEN json_valid(${alias}.payload_json) THEN
    CASE WHEN json_extract(${alias}.payload_json, '$.id') IS ${alias}.id
      THEN (${predicate(alias, bind)}) ELSE NULL END ELSE NULL END`;
}

export function countOnlyDailyPredicate(
  row: ScopedRowPredicate,
): ScopedRowPredicate {
  return {
    ...row,
    matches: () => '0',
    membership: [row.matches],
  };
}

/** The full SQL cohort is a conservative candidate superset of the stock
 * decoder. Current visibility is exact for the read; marker rules additionally
 * watch potential membership before/after a hidden record can be revealed. */
export function dailyReadMutationPredicate(
  read: DailyReadMembership,
): ScopedRowPredicate {
  const row = scopedRowPredicate({
    table: STORAGE_TABLES[read.kind].table,
    recordKind: read.kind,
    parameters: scopeScalars(read.parameters),
    query(source, current) {
      return `SELECT 1 FROM ${source} r WHERE ${current ? currentEvidenceCondition(read.kind) + ' AND ' : ''} (${read.sql})`;
    },
  });
  const checked = {
    ...row,
    matches: guardedDailyPredicate(row.matches),
    potential: guardedDailyPredicate(row.potential),
  };
  return read.mode === 'count' ? countOnlyDailyPredicate(checked) : checked;
}

/** A newer transcript revision outside the report day can retire a selected
 * segment. Compare the actual current family with its reconstructed prior
 * table for INSERT, DELETE and UPDATE; text-only changes outside the day do
 * not change selected evidence. The independent count cohort needs only the
 * first/last segment of a selected recording family. */
export function dailyTranscriptFamilyPredicate(
  family: 'revision' | 'recording-count',
  scope: EvidenceCandidateScope,
  suffix: string,
  parameters: readonly SqlValue[],
): ScopedRowPredicate {
  const kind = family === 'revision' ? 'transcript_segment' : 'source_record';
  const cohort = dailyEventCohort(kind, scope);
  const transcript = (alias: string) =>
    `json_extract(${alias}.payload_json, '$.transcriptId')`;
  const recording = (alias: string) =>
    `json_extract(${alias}.payload_json, '$.recordingSourceId')`;
  const bound = scopeScalars([...cohort.parameters, ...parameters]);
  const revisionCohort = (table: string, alias: string) =>
    `SELECT 1 FROM ${table} r WHERE ${transcript('r')} = ${transcript(alias)}
      AND ${currentEvidenceCondition('transcript_segment')} AND ${cohort.sql} ${suffix}`;
  const prior = (oldAlias: string, newAlias?: string) =>
    scopedPriorEventRows({
      table: 'transcript_segments',
      columns: scopedRecordColumns,
      keys: ['id'],
      oldAlias,
      newAlias,
      affected: actual =>
        `${transcript(actual)} = ${transcript(oldAlias)}${newAlias ? ' OR ' + transcript(actual) + ' = ' + transcript(newAlias) : ''}`,
    });
  const revisionChanged = (alias: string, previous: string) =>
    `EXISTS (${revisionCohort('main.transcript_segments', alias)}) <>
      EXISTS (WITH transcript_segments AS (${previous}) ${revisionCohort('transcript_segments', alias)})`;
  const row = scopedRowPredicate({
    table: STORAGE_TABLES.transcript_segment.table,
    parameters: family === 'revision' ? [...bound, ...bound] : bound,
    query(source, current) {
      const dependency =
        family === 'revision'
          ? revisionChanged('event', prior('event'))
          : `EXISTS (SELECT 1 FROM main.source_records r WHERE r.id = ${recording('event')}
              AND ${current ? currentEvidenceCondition(kind) + ' AND ' : ''} ${cohort.sql} ${suffix})
          AND NOT EXISTS (SELECT 1 FROM main.transcript_segments other
            WHERE ${recording('other')} = ${recording('event')} AND other.id <> event.id)`;
      return `SELECT 1 FROM ${source} event WHERE ${dependency}`;
    },
  });
  const familyGuard = (predicate: ScopedSqlPredicate): ScopedSqlPredicate =>
    guardedDailyPredicate(
      (alias, bind) => `CASE WHEN
      json_type(${alias}.payload_json, '$.recordingSourceId') = 'text'
      AND json_type(${alias}.payload_json, '$.transcriptId') = 'text'
      AND json_type(${alias}.payload_json, '$.revision') = 'integer'
      THEN (${predicate(alias, bind)}) ELSE NULL END`,
    );
  const checked = {
    ...row,
    matches: familyGuard(row.matches),
    potential: familyGuard(row.potential),
  };
  if (family === 'recording-count')
    return {
      ...countOnlyDailyPredicate(checked),
      updates: (
        old,
        next,
        bind,
      ) => `(${recording(old)} IS NOT ${recording(next)}) AND
      (coalesce((${checked.matches(old, bind)}),1) OR coalesce((${checked.matches(next, bind)}),1))`,
    };
  return {
    ...countOnlyDailyPredicate(checked),
    updates: (old, next, bind) => {
      const previous = prior(old, next);
      const changed = (alias: string) =>
        bindScopedSqlParameters(revisionChanged(alias, previous), bind);
      return familyGuard(() =>
        familyGuard(() => `(${changed(old)}) OR (${changed(next)})`)(
          next,
          bind,
        ),
      )(old, bind);
    },
  };
}
