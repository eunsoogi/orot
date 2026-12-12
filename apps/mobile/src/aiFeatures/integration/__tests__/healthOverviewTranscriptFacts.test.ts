import type { RecordMap } from '@orot/storage';
import { healthOverviewTranscriptFacts } from '../healthOverviewTranscriptFacts';
import {
  entry,
  healthObservation,
} from '../testSupport/personalEvidenceTestSupport';

// #3377: the overview sends at most 300 transcript characters per segment.
function transcriptFacts(text: string) {
  const { id, effectiveAt, ingestedAt, recordedAt, provenance, reviewState } =
    healthObservation('synthetic-transcript', [])
      .record as RecordMap['health_observation'];
  return healthOverviewTranscriptFacts(
    entry('transcript_segment', {
      id,
      effectiveAt,
      ingestedAt,
      recordedAt,
      provenance,
      reviewState,
      transcriptId: 'synthetic',
      recordingSourceId: 'synthetic-recording',
      segmentOrdinal: 0,
      revision: 1,
      text,
      language: 'ko-KR',
      recordingDurationMs: 60_000,
      audioRange: { startMs: 0, endMs: 4_000 },
    }),
  );
}

test('a 300-character transcript is sent unchanged', () => {
  const text = '가'.repeat(299) + '끝';
  expect(transcriptFacts(text).text).toBe(text);
});

test('a 301-character transcript is cut to 300 characters plus an ellipsis', () => {
  const text = '가'.repeat(300) + '끝';
  const sent = transcriptFacts(text).text;
  expect(sent).toBe(`${'가'.repeat(300)}…`);
  expect(sent).toHaveLength(301);
});
