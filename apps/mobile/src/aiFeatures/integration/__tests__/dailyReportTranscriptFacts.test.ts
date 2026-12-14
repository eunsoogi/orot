// The Daily Summary observation line for a recording transcript names the
// range as a part of the recording, so it is not read as a clock time next to
// the fact's own time. Synthetic data only.
import type { LocalHealthEvidenceRecord } from '../../../healthEvidence/localEvidenceQueries';
import { dailyReportTranscriptFact } from '../dailyReportTranscriptFacts';

type TranscriptValue = Extract<
  LocalHealthEvidenceRecord,
  { kind: 'transcript_segment' }
>;

const item = {
  kind: 'transcript_segment',
  record: {
    text: '합성 전사 문장',
    audioRange: { startMs: 5000, endMs: 12000 },
  },
} as TranscriptValue;

test('the observation line names the transcript range as a part of the recording', () => {
  const { detail, displayDetail } = dailyReportTranscriptFact(item);
  expect(displayDetail).toBe(
    '녹음 전사 (녹음 5초부터 12초까지): 합성 전사 문장',
  );
  // Model-facing elapsed notation and the unknown-speaker note stay unchanged.
  expect(detail).toBe(
    '녹음 전사 (녹음 0:05–0:12 구간, 화자 미확인): 합성 전사 문장',
  );
});

test('past one hour the display reads hours in words while model text stays unchanged', () => {
  const { detail, displayDetail } = dailyReportTranscriptFact({
    ...item,
    record: {
      ...item.record,
      audioRange: { startMs: 3661000, endMs: 3725000 },
    },
  } as TranscriptValue);
  expect(displayDetail).toBe(
    '녹음 전사 (녹음 1시간 1분 1초부터 1시간 2분 5초까지): 합성 전사 문장',
  );
  expect(detail).toBe(
    '녹음 전사 (녹음 61:01–62:05 구간, 화자 미확인): 합성 전사 문장',
  );
});
