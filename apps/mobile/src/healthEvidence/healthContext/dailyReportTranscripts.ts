import {
  recordDailyReadMembership,
  type DailySnapshotMembership,
} from './dailyReportSourceMembership';
import type {
  DailyReportSourceCoverage,
  TranscriptEvidenceSegment,
} from '@orot/domain';
import {
  localQueryTimestampKey,
  localQueryTimestampKeyExpression,
  parseRecord,
  STORAGE_TABLES,
  type SqlExecutor,
} from '@orot/storage';
import { candidateScopeCondition } from '../evidenceCandidateScope';
import type { EvidenceCandidateScope } from '../evidenceCandidateScope';
import type { LocalHealthEvidenceRecord } from '../localEvidenceQueries';
import type { SnapshotRevisionInput } from './finishDailyReportSnapshot';
import {
  dailyReportSourceRecordIsAvailable,
  type DailyReportCalendarWindow,
} from './dailyReportWindow';

/** Transcript segments sent per day. */
const segmentLimit = 24;

/**
 * Generation only: the current revision of each recording transcript segment
 * spoken on the report day, read in the snapshot transaction. A segment is
 * dated by the time it was spoken (recording start plus its audio offset).
 * A corrected segment replaces its earlier revision, which stays stored; the
 * saved report keeps the exact revision it read, so a later correction makes
 * that report stale without deleting it. Recordings of the day that have no
 * transcript are only counted for the screen; their audio is never read.
 */
export async function readDailyReportTranscripts(
  tx: SqlExecutor,
  calendar: DailyReportCalendarWindow,
  scope: EvidenceCandidateScope,
  membership?: DailySnapshotMembership,
): Promise<{
  values: LocalHealthEvidenceRecord[];
  revisions: SnapshotRevisionInput[];
  coverage?: DailyReportSourceCoverage;
}> {
  const values: LocalHealthEvidenceRecord[] = [];
  const revisions: SnapshotRevisionInput[] = [];
  if (!calendar.dataWindow) return { values, revisions };
  const spoken = localQueryTimestampKeyExpression('r.effective_at');
  const ingestion = localQueryTimestampKeyExpression('r.ingested_at');
  const day = [
    localQueryTimestampKey(calendar.interval.fromInclusive),
    localQueryTimestampKey(calendar.effectiveCutoff),
    localQueryTimestampKey(calendar.generationCutoff),
  ];
  const ofDay = `${spoken} >= ? AND ${spoken} < ? AND ${ingestion} <= ?`;
  const segments = candidateScopeCondition('transcript_segment', scope);
  recordDailyReadMembership(
    membership,
    'transcript_segment',
    scope,
    `AND ${ofDay}`,
    day,
  );
  membership?.transcriptFamilies('revision', scope, `AND ${ofDay}`, day);
  const rows = (
    await tx.execute(
      `SELECT r.id, r.payload_json FROM ${STORAGE_TABLES.transcript_segment.table} r
        WHERE ${segments.sql} AND ${ofDay}
        ORDER BY r.effective_at, json_extract(r.payload_json, '$.recordingSourceId'),
          json_extract(r.payload_json, '$.segmentOrdinal'), r.id
        LIMIT ${segmentLimit + 1}`,
      [...segments.parameters, ...day],
    )
  ).rows;
  // Recordings of the day without any transcript are only counted.
  const recordings = candidateScopeCondition('source_record', scope);
  const audioDay = `AND json_extract(r.payload_json, '$.sourceKind') = 'audio_recording' AND ${ofDay}`;
  const noTranscript = `AND NOT EXISTS (SELECT 1 FROM ${STORAGE_TABLES.transcript_segment.table} t
            WHERE json_extract(t.payload_json, '$.recordingSourceId') = r.id)`;
  recordDailyReadMembership(
    membership,
    'source_record',
    scope,
    `${audioDay} ${noTranscript}`,
    day,
    'count',
  );
  membership?.transcriptFamilies('recording-count', scope, audioDay, day);
  const [untranscribed] = (
    await tx.execute(
      `SELECT count(*) AS count FROM ${STORAGE_TABLES.source_record.table} r
        WHERE ${recordings.sql}
          ${audioDay} ${noTranscript}`,
      [...recordings.parameters, ...day],
    )
  ).rows;
  const missing = Number(untranscribed?.count ?? 0);
  if (!rows.length && !missing) return { values, revisions };
  let unreadable = 0;
  for (const row of rows.slice(0, segmentLimit)) {
    if (typeof row.payload_json !== 'string') {
      unreadable++;
      continue;
    }
    const payload = JSON.parse(row.payload_json) as Record<string, unknown>;
    const segment = parseRecord(
      'transcript_segment',
      payload,
    ) as TranscriptEvidenceSegment;
    if (segment.id !== row.id)
      throw new Error('Daily report transcript identity mismatch.');
    const record = {
      source: 'transcript_segment',
      recordId: segment.id,
      occurrence: { startInclusive: segment.effectiveAt },
      ingestedAt: segment.ingestedAt,
    };
    if (!dailyReportSourceRecordIsAvailable(record, calendar)) continue;
    revisions.push({
      record,
      payload,
      lineage: {
        source: 'transcript_segment',
        recordId: segment.id,
        kind: 'transcript_segment',
        localId: segment.id,
      },
    });
    values.push({ kind: 'transcript_segment', record: segment });
  }
  const omitted = rows.length > segmentLimit;
  return {
    values,
    revisions,
    coverage: {
      source: 'recording_transcript',
      status: missing || unreadable || omitted ? 'partial' : 'available',
      limitationCodes: [
        ...(missing ? ['recording_transcript_unavailable'] : []),
        ...(unreadable ? ['transcript_segment_unreadable'] : []),
        ...(omitted ? ['transcript_segments_omitted'] : []),
        // The screen shows "not included" instead of "partly included".
        ...(values.length ? [] : ['transcript_segments_none_included']),
      ],
    },
  };
}
