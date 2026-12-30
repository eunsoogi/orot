// Guard: the Daily Summary model input for recording transcripts does not pass
// through the translated display copy, source labels or limitation notices.
// If any of those were wired into the model path, the sentinel below would
// reach `modelText`. Synthetic data only.
import type {
  DailyReportSourceRecord,
  TranscriptEvidenceSegment,
} from '@orot/domain';
import { formatDateTime, t } from '../../../i18n';
import type { LocalHealthEvidenceRecord } from '../../../healthEvidence/localEvidenceQueries';
import type { LocalEvidenceData } from '../../../healthEvidence/localEvidenceData';
import { dailyReportFacts } from '../dailyReportFacts';
import { dailyReportProviderFacts } from '../dailyReportProjection';

const SENTINEL = 'DISPLAY-ONLY-SENTINEL';
jest.mock('../../../i18n', () => ({
  ...jest.requireActual('../../../i18n'),
  // A model reads the same word for the kind of origin as a person.
  t: (key: string) =>
    key.startsWith('evidenceValue.enumLabels.origin')
      ? jest.requireActual('../../../i18n').t(key)
      : 'DISPLAY-ONLY-SENTINEL',
}));
jest.mock('../dailyReportCoveragePresentation', () => ({
  ...jest.requireActual('../dailyReportCoveragePresentation'),
  sourceLabel: () => SENTINEL,
  sourceSymbol: () => SENTINEL,
  limitationLabel: () => SENTINEL,
}));

const SPOKEN_AT = '2035-01-01T02:00:01.000Z';
const INGESTED = '2035-01-01T02:00:06.000Z';

function segment(text: string): TranscriptEvidenceSegment {
  return {
    id: 'synthetic-recording:segment:0:r1',
    transcriptId: 'synthetic-recording:segment:0',
    recordingSourceId: 'synthetic-recording',
    segmentOrdinal: 0,
    revision: 1,
    text,
    language: 'ko-KR',
    recordingDurationMs: 125000,
    audioRange: { startMs: 61000, endMs: 64500 },
    effectiveAt: SPOKEN_AT,
    recordedAt: INGESTED,
    ingestedAt: INGESTED,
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
}

function values(text: string) {
  return [
    { kind: 'transcript_segment', record: segment(text) },
  ] as LocalHealthEvidenceRecord[];
}

function facts(text: string) {
  const [{ record }] = values(text) as [
    Extract<LocalHealthEvidenceRecord, { kind: 'transcript_segment' }>,
  ];
  const sources: DailyReportSourceRecord[] = [
    {
      source: 'transcript_segment',
      recordId: record.id,
      revision: '1',
      occurrence: { startInclusive: SPOKEN_AT },
      ingestedAt: INGESTED,
    },
  ];
  return dailyReportFacts(values(text), sources, reportZone);
}

const reportZone = 'Asia/Seoul';
const shown = (instant: string) =>
  formatDateTime(new Date(instant), reportZone);
const derived = t('evidenceValue.enumLabels.origin.derived');

test('transcript model input keeps its exact model-facing wording', () => {
  expect(facts('합성 전사 문장').map(fact => fact.modelText)).toEqual([
    `녹음 전사 (녹음 1:01–1:04 구간, 화자 미확인): 합성 전사 문장 · 시각: ${shown(SPOKEN_AT)} · 기록 출처 유형: ${derived}`,
  ]);
  const [long] = facts('가'.repeat(301));
  expect(long!.modelText).toBe(
    `녹음 전사 (녹음 1:01–1:04 구간, 화자 미확인): ${'가'.repeat(300)}… · 시각: ${shown(SPOKEN_AT)} · 기록 출처 유형: ${derived}`,
  );
});

test('display-only transcript copy never reaches the model', () => {
  for (const fact of facts('합성 전사 문장')) {
    // The display path did run through the mocked copy.
    expect(fact.text).toContain(SENTINEL);
    expect(fact.modelText).not.toContain(SENTINEL);
  }
});

test('the provider projection adds no display copy to the transcript model text', async () => {
  // The last step before the model: redaction of the model text only.
  const data = {
    findIdentifiers: async () => [],
  } as unknown as LocalEvidenceData;
  const projected = await dailyReportProviderFacts(
    data,
    values('합성 전사 문장'),
    facts('합성 전사 문장'),
    new AbortController().signal,
  );
  expect(projected).toEqual([
    {
      text: `녹음 전사 (녹음 1:01–1:04 구간, 화자 미확인): 합성 전사 문장 · 시각: ${shown(SPOKEN_AT)} · 기록 출처 유형: ${derived}`,
    },
  ]);
  expect(JSON.stringify(projected)).not.toContain(SENTINEL);
});
