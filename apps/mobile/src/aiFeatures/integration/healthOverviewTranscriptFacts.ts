import type { LocalHealthEvidenceRecord } from '../../healthEvidence/localEvidenceRepository';
import { healthOverviewFacts } from './healthOverviewFacts';

/** Transcript characters sent per segment, as in the daily report. */
const textLength = 300;

/**
 * An overview transcript sample carries the stored text of the current
 * segment revision and its place in the recording. Other kinds keep the
 * shared projection unchanged.
 */
export function healthOverviewTranscriptFacts(
  entry: LocalHealthEvidenceRecord,
): Record<string, unknown> {
  const facts = healthOverviewFacts(entry);
  if (entry.kind !== 'transcript_segment') return facts;
  const { text, audioRange } = entry.record;
  return {
    ...facts,
    text: text.length > textLength ? `${text.slice(0, textLength)}…` : text,
    audioRange: { startMs: audioRange.startMs, endMs: audioRange.endMs },
  };
}
