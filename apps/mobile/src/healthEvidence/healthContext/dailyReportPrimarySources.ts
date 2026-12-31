import {
  recordDailyReadMembership,
  type DailySnapshotMembership,
} from './dailyReportSourceMembership';
import {
  localQueryTimestampKey,
  localQueryTimestampKeyExpression,
  parseRecord,
  STORAGE_TABLES,
} from '@orot/storage';
import type { RecordKind, SqlExecutor } from '@orot/storage';
import type {
  DailyReportSourceCoverage,
  DailyReportSourceRecord,
} from '@orot/domain';
import { readSelectedEvidenceRows } from '../readSelectedEvidenceRows';
import {
  candidateScopeCondition,
  type EvidenceCandidateScope,
} from '../evidenceCandidateScope';
import type { LocalHealthEvidenceRecord } from '../localEvidenceQueries';
import { dailyReportCandidateOrder } from './dailyReportCandidateOrder';
import { dailyReportObservationCohort } from './dailyReportObservationCohort';
import { dailyReportOccurrence } from './dailyReportOccurrence';
import type { SnapshotRevisionInput } from './finishDailyReportSnapshot';
import {
  dailyReportSourceRecordIsAvailable,
  type DailyReportCalendarWindow,
} from './dailyReportWindow';

export const dailyReportPrimarySourceKinds = [
  'health_observation',
  'symptom_entry',
  'dose_event',
  'appointment',
] as const;

/** Of all observations, the Daily Report uses measurements and sleep. */
export const dailyReportObservationFamily =
  "(json_extract(r.payload_json, '$.observationKind') = 'measurement' OR json_extract(r.payload_json, '$.concept') IN ('sleep', 'HKCategoryTypeIdentifierSleepAnalysis'))";

/** Same current-day admissions for saved preparation and the read-only Overview check.
 * `any` stops at one admitted record, so a day full of records costs no more
 * than one. If it opened one and admitted none, `eligibility` reads them all. */
export async function readDailyReportPrimarySources(
  tx: SqlExecutor,
  calendar: DailyReportCalendarWindow,
  scope: EvidenceCandidateScope,
  signal?: AbortSignal,
  purpose: 'report' | 'eligibility' | 'any' = 'report',
  membership?: DailySnapshotMembership,
) {
  const revisions: SnapshotRevisionInput[] = [];
  const values: LocalHealthEvidenceRecord[] = [];
  const coverage: DailyReportSourceCoverage[] = [];
  const any = purpose === 'any';
  let opened = 0;
  for (const kind of dailyReportPrimarySourceKinds) {
    if (any && values.length) break;
    if (signal?.aborted) throw new Error('Daily report snapshot cancelled.');
    const selected = candidateScopeCondition(kind, scope);
    const start = localQueryTimestampKeyExpression(
      kind === 'symptom_entry'
        ? "coalesce(json_extract(r.payload_json, '$.startedAt'), r.effective_at)"
        : 'r.effective_at',
    );
    const end = localQueryTimestampKeyExpression(
      kind === 'symptom_entry'
        ? "json_extract(r.payload_json, '$.resolvedAt')"
        : "json_extract(r.payload_json, '$.endedAt')",
    );
    const ingestion = localQueryTimestampKeyExpression('r.ingested_at');
    const family =
      kind === 'health_observation'
        ? `AND ${dailyReportObservationFamily}`
        : '';
    const cohort =
      calendar.dataWindow && kind === 'health_observation'
        ? await dailyReportObservationCohort(tx, calendar)
        : undefined;
    // Eligibility is exhaustive; it does not display diversity/severity
    // ranking. Report generation retains its original ranking with either cohort.
    const order =
      cohort && purpose === 'eligibility'
        ? `${start} DESC, r.id`
        : dailyReportCandidateOrder(kind, start);
    const from = cohort?.from ?? `${STORAGE_TABLES[kind].table} r`;
    const predicate = `${family} AND ${ingestion} <= ? AND ${start} < ? AND (${start} >= ? OR (${end} > ?) ${kind === 'symptom_entry' ? "OR (json_extract(r.payload_json, '$.status') = 'active' AND json_extract(r.payload_json, '$.resolvedAt') IS NULL)" : ''})`;
    const parameters = [
      localQueryTimestampKey(calendar.generationCutoff),
      localQueryTimestampKey(
        kind === 'appointment'
          ? calendar.interval.toExclusive
          : calendar.effectiveCutoff,
      ),
      localQueryTimestampKey(calendar.interval.fromInclusive),
      localQueryTimestampKey(calendar.interval.fromInclusive),
    ];
    if (calendar.dataWindow)
      recordDailyReadMembership(membership, kind, scope, predicate, parameters);
    const rows = calendar.dataWindow
      ? (
          await (any ? readOneRow : readSelectedEvidenceRows)(
            tx,
            `SELECT r.id, r.payload_json, length(CAST(r.payload_json AS BLOB)) AS payload_bytes FROM ${from} WHERE ${selected.sql} ${predicate} ${any ? '' : `ORDER BY ${order}`}`,
            [
              ...(cohort?.parameters ?? []),
              ...selected.parameters,
              ...parameters,
            ],
            signal,
          )
        ).rows
      : [];
    opened += rows.length;
    let partial = false;
    for (const row of rows) {
      if (
        typeof row.payload_json !== 'string' ||
        typeof row.payload_bytes !== 'number'
      ) {
        partial = true;
        continue;
      }
      const payload = JSON.parse(row.payload_json) as Record<string, unknown>;
      const parsed = parseRecord(kind, payload);
      if (parsed.id !== row.id)
        throw new Error('Daily report record identity mismatch.');
      const decoded = { kind, record: parsed } as LocalHealthEvidenceRecord;
      const temporal = dailyReportOccurrence(decoded, payload, calendar);
      if (!temporal) {
        partial = true;
        continue;
      }
      const record: Omit<DailyReportSourceRecord, 'revision'> = {
        source: kind,
        recordId: String(payload.id),
        ...temporal,
        ingestedAt: parsed.ingestedAt,
      };
      if (!dailyReportSourceRecordIsAvailable(record, calendar)) continue;
      revisions.push({
        record,
        payload,
        lineage: {
          source: kind,
          recordId: record.recordId,
          kind: kind as RecordKind,
          localId: record.recordId,
        },
      });
      values.push(decoded);
    }
    coverage.push({
      source: kind,
      status: partial ? 'partial' : 'unknown',
      limitationCodes: [
        'source_sync_unknown',
        ...(kind === 'symptom_entry' &&
        revisions.some(({ record }) => record.contextRole === 'ongoing_symptom')
          ? ['ongoing_symptom_context']
          : []),
        ...(partial ? ['snapshot_incomplete', 'bounded_source_sampling'] : []),
        ...(kind === 'dose_event' ? ['medication_names_not_resolved'] : []),
        ...(kind === 'appointment' ? ['confirmed_appointments_only'] : []),
      ],
    });
  }
  return { values, revisions, coverage, opened };
}

const readOneRow: typeof readSelectedEvidenceRows = (tx, sql, parameters) =>
  tx.execute(`${sql} LIMIT 1`, [...parameters]);
