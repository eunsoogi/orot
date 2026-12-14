import { TranscriptEvidenceSegmentSchema } from '@orot/domain';
import {
  requireLiveCheckpointSource,
  type RecordWriter,
  type SqlExecutor,
} from '@orot/storage';
import { currentEncounterTranscriptPageSql } from '../agent/encounter/currentTranscriptPageSql';
import { utf8ByteLength } from '../aiFeatures/integration/evidenceUtils';

const batch = 16;
const maxTranscriptBytes = 6_000;

/** Reads a single live audio recording's committed transcript segments within
 * the 6,000 UTF-8 byte snapshot limit used for title generation and save rechecks. */
export async function readRecordingTitleSnapshot(
  writer: RecordWriter,
  sql: SqlExecutor | undefined,
  id: string,
  current: () => boolean,
) {
  if (!sql || !current()) return;
  await requireLiveCheckpointSource(sql, id);
  const source = await writer.get('source_record', id);
  if (source?.sourceKind !== 'audio_recording' || !current()) return;
  let last = { ordinal: -1, id: '' };
  let bytes = 0;
  const segments: { id: string; revision: number; text: string }[] = [];
  for (;;) {
    const { rows } = await sql.execute(currentEncounterTranscriptPageSql, [
      id,
      last.ordinal,
      last.id,
      batch,
    ]);
    if (!current()) return;
    for (const row of rows) {
      const segment = TranscriptEvidenceSegmentSchema.parse(
        JSON.parse(String(row.payload_json)),
      );
      if (
        segment.recordingSourceId !== id ||
        segment.segmentOrdinal <= last.ordinal
      )
        return;
      bytes += utf8ByteLength(segment.text) + 1;
      if (bytes > maxTranscriptBytes) return;
      last = { ordinal: segment.segmentOrdinal, id: segment.id };
      segments.push({
        id: segment.id,
        revision: segment.revision,
        text: segment.text,
      });
    }
    if (rows.length < batch) break;
  }
  if (!segments.length || !current()) return;
  return { source, segments };
}
