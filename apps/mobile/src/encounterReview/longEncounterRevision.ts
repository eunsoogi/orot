import {
  isTranscriptCorrection,
  TranscriptRevisionIdentitySchema,
} from '@orot/domain';
import type { RecordRepository, SqlDatabase } from '@orot/storage';
import { requireLiveCheckpointSource } from '@orot/storage';
import { awaitIndependentReadSettlement } from '../storage/protectedReadEpoch';
import { currentEncounterIdentityPageSql } from '../agent/encounter/currentTranscriptPageSql';

type Identity = ReturnType<typeof TranscriptRevisionIdentitySchema.parse>;

/** A metadata-only witness; no prior or current transcript body is retained
 * just to decide if a retired generation can be replaced. */
export async function readLongEncounterRevision(
  database: SqlDatabase,
  repository: RecordRepository,
  sourceId: string,
  signal: AbortSignal,
) {
  if (
    !(await awaitIndependentReadSettlement(database, undefined, signal)) ||
    signal.aborted
  )
    return;
  return repository.transaction(async (writer, sql) => {
    if (!sql || signal.aborted) return;
    await requireLiveCheckpointSource(sql, sourceId);
    if (
      (await writer.get('source_record', sourceId))?.sourceKind !==
      'audio_recording'
    )
      return;
    const rows: Identity[] = [];
    const seen = new Set<string>();
    let ordinal = -1;
    let id = '';
    for (;;) {
      if (signal.aborted) return;
      const page = await sql.execute(currentEncounterIdentityPageSql, [
        sourceId,
        ordinal,
        id,
        16,
      ]);
      for (const row of page.rows) {
        const entry = TranscriptRevisionIdentitySchema.parse(
          JSON.parse(String(row.identity)),
        );
        if (
          entry.recordingSourceId !== sourceId ||
          entry.id !== entry.transcriptId + ':r' + entry.revision ||
          entry.segmentOrdinal < ordinal ||
          (entry.segmentOrdinal === ordinal && entry.id <= id) ||
          seen.has(entry.transcriptId)
        )
          return;
        seen.add(entry.transcriptId);
        rows.push(entry);
        ordinal = entry.segmentOrdinal;
        id = entry.id;
      }
      if (page.rows.length < 16) break;
    }
    return !signal.aborted && rows.length > 8 ? rows : undefined;
  });
}

export function isCorrectedLongEncounter(
  before: Identity[],
  current: Identity[],
) {
  if (before.length !== current.length) return false;
  const byTranscript = new Map(current.map(row => [row.transcriptId, row]));
  let changed = false;
  for (const prior of before) {
    const next = byTranscript.get(prior.transcriptId);
    if (!next) return false;
    if (JSON.stringify(next) === JSON.stringify(prior)) continue;
    if (!isTranscriptCorrection(prior, next)) return false;
    changed = true;
  }
  return changed;
}
