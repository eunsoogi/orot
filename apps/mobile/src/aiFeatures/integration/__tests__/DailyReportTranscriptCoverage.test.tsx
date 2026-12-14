// The recording transcript card of the Daily Summary (badge and reasons) and
// the whole transcript observation line as shown to the person. Synthetic
// data only.
import { fireEvent, render } from '@testing-library/react-native';
import type {
  DailyReportSourceCoverage,
  DailyReportSourceRecord,
  TranscriptEvidenceSegment,
} from '@orot/domain';
import type { LocalHealthEvidenceRecord } from '../../../healthEvidence/localEvidenceQueries';
import { DailyReportCoverage } from '../DailyReportCoverage';
import { dailyReportFacts } from '../dailyReportFacts';

jest.mock('../../../layout/AppSymbol', () => ({ AppSymbol: () => null }));

const transcriptCard = (limitationCodes: string[], count: number) =>
  render(
    <DailyReportCoverage
      coverage={[
        {
          source: 'recording_transcript',
          status: 'partial',
          limitationCodes,
        } satisfies DailyReportSourceCoverage,
      ]}
      sourceCounts={new Map([['recording_transcript', count]])}
      timeZone="Asia/Seoul"
    />,
  );

const UNAVAILABLE =
  '전사가 없는 녹음은 반영하지 않았어요. 녹음을 전사한 뒤 요약을 다시 만들면 반영돼요.';

test('a day without any included transcript says "not included", not "partly included"', async () => {
  const view = await transcriptCard(
    ['recording_transcript_unavailable', 'transcript_segments_none_included'],
    0,
  );
  expect(view.getByText('반영 안 됨')).toBeTruthy();
  expect(view.queryByText('일부만 포함')).toBeNull();
  await fireEvent.press(
    view.getByLabelText('녹음 전사: 제한과 확인 시각 보기'),
  );
  expect(view.getByText(UNAVAILABLE)).toBeTruthy();
  // The state marker has no reason line of its own.
  expect(view.queryByText('자료에 추가 제한이 있어요.')).toBeNull();
});

test.each([
  [['recording_transcript_unavailable'], UNAVAILABLE],
  [
    ['transcript_segments_omitted'],
    '전사 구간이 많아 앞부분 일부만 반영했어요.',
  ],
  [
    ['transcript_segment_unreadable'],
    '읽지 못한 전사 구간은 반영하지 않았어요.',
  ],
])(
  'a day with some included transcripts is partly included: %s',
  async (codes, reason) => {
    const view = await transcriptCard(codes, 3);
    expect(view.queryByText('일부만 포함')).toBeNull();
    expect(view.queryByText('반영 안 됨')).toBeNull();
    await fireEvent.press(
      view.getByLabelText('녹음 전사: 제한과 확인 시각 보기'),
    );
    expect(view.getByText(reason)).toBeTruthy();
  },
);

test('the transcript observation line names the recording as its source', () => {
  const spokenAt = '2035-01-01T02:00:01.000Z';
  const record: TranscriptEvidenceSegment = {
    id: 'synthetic-recording:segment:0:r1',
    transcriptId: 'synthetic-recording:segment:0',
    recordingSourceId: 'synthetic-recording',
    segmentOrdinal: 0,
    revision: 1,
    text: '합성 전사 문장',
    language: 'ko-KR',
    recordingDurationMs: 125000,
    audioRange: { startMs: 61000, endMs: 64500 },
    effectiveAt: spokenAt,
    recordedAt: spokenAt,
    ingestedAt: spokenAt,
    provenance: {
      origin: 'derived',
      sourceRecordIds: ['synthetic-recording'],
      source: {
        system: 'Apple Speech',
        sourceIdentifier: 'synthetic_transcriber',
        sourceVersion: 'synthetic',
      },
    },
    reviewState: { status: 'unreviewed' },
  };
  const sources: DailyReportSourceRecord[] = [
    {
      source: 'transcript_segment',
      recordId: record.id,
      revision: '1',
      occurrence: { startInclusive: spokenAt },
      ingestedAt: spokenAt,
    },
  ];
  const [fact] = dailyReportFacts(
    [{ kind: 'transcript_segment', record }] as LocalHealthEvidenceRecord[],
    sources,
  );
  expect(fact!.text).toMatch(
    /^녹음 전사 \(녹음 1분 1초부터 1분 5초까지\): 합성 전사 문장 · 시각: .+ · 출처: 녹음 \(파생 기록\)$/,
  );
  expect(fact!.text).not.toContain('Apple Speech');
});
