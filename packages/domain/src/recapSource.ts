import { z } from 'zod';
import type { RecapInput, RecapResult } from './recap';
import { TranscriptEvidenceSegmentSchema } from './transcripts';

const segmentFields = TranscriptEvidenceSegmentSchema.shape;
/** Metadata-only identity of the current immutable transcript revision. */
export const TranscriptRevisionIdentitySchema = z.strictObject({
  id: segmentFields.id,
  transcriptId: segmentFields.transcriptId,
  recordingSourceId: segmentFields.recordingSourceId,
  segmentOrdinal: segmentFields.segmentOrdinal,
  revision: segmentFields.revision,
  recordingDurationMs: segmentFields.recordingDurationMs,
  audioRange: segmentFields.audioRange,
  effectiveAt: segmentFields.effectiveAt,
  provenance: segmentFields.provenance,
});
type TranscriptRevisionIdentity = z.infer<typeof TranscriptRevisionIdentitySchema>;

export function isTranscriptCorrection(
  segment: TranscriptRevisionIdentity,
  next: TranscriptRevisionIdentity,
) {
  return (
    next.transcriptId === segment.transcriptId &&
    next.revision > segment.revision &&
    next.provenance.origin === 'user_reported' &&
    next.provenance.sourceRecordIds.includes(segment.id) &&
    next.segmentOrdinal === segment.segmentOrdinal &&
    next.recordingSourceId === segment.recordingSourceId &&
    next.audioRange.startMs === segment.audioRange.startMs &&
    next.audioRange.endMs === segment.audioRange.endMs &&
    next.recordingDurationMs === segment.recordingDurationMs &&
    next.effectiveAt === segment.effectiveAt
  );
}

/** A correction keeps the exact recording, explicit visit binding and stable
 * segment identity. Only a strictly newer, user-corrected descendant may
 * replace a previously read segment; deletion and re-binding are not edits. */
export function recapSourceState(
  before: RecapInput,
  current: RecapInput,
): 'current' | 'corrected' | 'lost' {
  if (
    before.recordingSourceId !== current.recordingSourceId ||
    before.appointmentId !== current.appointmentId ||
    before.binding.fingerprint !== current.binding.fingerprint ||
    before.binding.version !== current.binding.version ||
    before.segments.length !== current.segments.length
  )
    return 'lost';
  let corrected = false;
  for (const segment of before.segments) {
    const next = current.segments.find((item) => item.transcriptId === segment.transcriptId);
    if (!next) return 'lost';
    if (JSON.stringify(next) === JSON.stringify(segment)) continue;
    if (!isTranscriptCorrection(segment, next)) return 'lost';
    corrected = true;
  }
  return corrected ? 'corrected' : 'current';
}

/** The original question survives only if its identity, text and immutable
 * revision all still match the same visit. New questions are not part of it. */
export function currentRecapQuestions(
  original: RecapInput['questions'],
  current: RecapInput['questions'],
): RecapInput['questions'] {
  return original.filter((question) =>
    current.some(
      (item) =>
        item.id === question.id &&
        item.appointmentId === question.appointmentId &&
        item.questionText === question.questionText &&
        item.revision === question.revision,
    ),
  );
}

/** A saved-in-memory result carries exact source revisions, not transcript
 * text. A write-time restart still requires a verified corrected descendant. */
export function recapResultSourceState(
  before: RecapResult,
  current: RecapInput,
): 'current' | 'corrected' | 'lost' {
  if (
    before.recordingSourceId !== current.recordingSourceId ||
    before.appointmentId !== current.appointmentId ||
    before.binding.fingerprint !== current.binding.fingerprint ||
    before.binding.version !== current.binding.version ||
    before.sources.length !== current.segments.length
  )
    return 'lost';
  let corrected = false;
  for (const source of before.sources) {
    const next = current.segments.find((item) => item.transcriptId === source.transcriptId);
    if (
      !next ||
      next.audioRange.startMs !== source.audioRange.startMs ||
      next.audioRange.endMs !== source.audioRange.endMs
    )
      return 'lost';
    if (next.id === source.segmentId && next.revision === source.revision) continue;
    if (
      next.revision <= source.revision ||
      next.provenance.origin !== 'user_reported' ||
      !next.provenance.sourceRecordIds.includes(source.segmentId)
    )
      return 'lost';
    corrected = true;
  }
  return corrected ? 'corrected' : 'current';
}
