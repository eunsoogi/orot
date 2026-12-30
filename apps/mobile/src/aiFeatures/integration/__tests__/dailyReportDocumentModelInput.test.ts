// Guard: the Daily Summary model input for imported documents does not pass
// through the display-only document names, source-card copy or link labels.
// If any of those were wired into the model path, the sentinel below would
// reach `modelText`. Synthetic data only.
import type { DailyReportSourceRecord } from '@orot/domain';
import { formatDateTime } from '../../../i18n';
import type { LocalEvidenceData } from '../../../healthEvidence/localEvidenceData';
import type { LocalHealthEvidenceRecord } from '../../../healthEvidence/localEvidenceQueries';
import {
  makeMedicalDocumentEvidenceSpans,
  makeMedicalDocumentSourceRecord,
} from '../../../medicalDocuments/medicalDocumentImportRecords';
import { syntheticCheckupDocument } from '../../../medicalDocuments/testSupport/syntheticCheckupDocument';
import { dailyReportFacts } from '../dailyReportFacts';
import { dailyReportProviderFacts } from '../dailyReportProjection';

const SENTINEL = 'DISPLAY-ONLY-SENTINEL';
jest.mock('../../../generatedReports/medicalDocumentReportDisplay', () => ({
  ...jest.requireActual(
    '../../../generatedReports/medicalDocumentReportDisplay',
  ),
  medicalDocumentLabelParts: () => [SENTINEL],
  medicalDocumentLabel: () => SENTINEL,
}));
jest.mock('../dailyReportDocumentCitationLabels', () => ({
  dailyReportDocumentCitationLabels: async () => [SENTINEL],
}));
jest.mock('../dailyReportCoveragePresentation', () => ({
  ...jest.requireActual('../dailyReportCoveragePresentation'),
  sourceLabel: () => SENTINEL,
  limitationLabel: () => SENTINEL,
}));

const reportZone = 'Asia/Seoul';
const IMPORTED = '2035-01-01T06:00:00.000Z';
const document = syntheticCheckupDocument(
  undefined,
  'synthetic-daily-checkup.pdf',
  '공복혈당 103 mg/dL',
);
const [span] = makeMedicalDocumentEvidenceSpans(document, IMPORTED);

function inputs(effectiveAt?: string) {
  const source = {
    ...makeMedicalDocumentSourceRecord(document, IMPORTED),
    ...(effectiveAt ? { effectiveAt } : {}),
  };
  const values = [
    { kind: 'source_record', record: source },
    { kind: 'evidence_span', record: span! },
  ] as LocalHealthEvidenceRecord[];
  const start = effectiveAt ?? IMPORTED;
  const sources: DailyReportSourceRecord[] = values.map(value => ({
    source: value.kind,
    recordId: value.record.id,
    revision: '1',
    occurrence: { startInclusive: start },
    ingestedAt: IMPORTED,
  }));
  return { values, sources };
}

function facts(effectiveAt?: string) {
  const { values, sources } = inputs(effectiveAt);
  return dailyReportFacts(values, sources, reportZone);
}

/** The moment as the app shows it; a model never reads the stored instant. */
const shown = (instant: string) =>
  formatDateTime(new Date(instant), reportZone);

test('document model input keeps its exact model-facing wording', () => {
  expect(facts().map(fact => fact.modelText)).toEqual([
    `가져온 의료 문서: synthetic-daily-checkup.pdf · 검사일: 미확인(추정하지 않음) · 가져온 시각: ${shown(IMPORTED)} · 시각: ${shown(IMPORTED)} · 기록 출처 유형: 가져온 기록`,
    `synthetic-daily-checkup.pdf 1쪽 발췌 (검사일: 미확인): 공복혈당 103 mg/dL · 시각: ${shown(IMPORTED)} · 기록 출처 유형: 가져온 기록`,
  ]);
  const exam = '2034-12-20T00:00:00+09:00';
  expect(facts(exam).map(fact => fact.modelText)).toEqual([
    `가져온 의료 문서: synthetic-daily-checkup.pdf · 검사일: 2034-12-20 · 가져온 시각: ${shown(IMPORTED)} · 시각: ${shown(exam)} · 기록 출처 유형: 가져온 기록`,
    `synthetic-daily-checkup.pdf 1쪽 발췌 (검사일: 2034-12-20): 공복혈당 103 mg/dL · 시각: ${shown(exam)} · 기록 출처 유형: 가져온 기록`,
  ]);
});

test('display-only document copy never reaches the model or the saved fact', () => {
  for (const fact of [...facts(), ...facts('2034-12-20T00:00:00+09:00')]) {
    expect(fact.modelText).not.toContain(SENTINEL);
    expect(fact.text).not.toContain(SENTINEL);
  }
});

test('the provider projection adds no display copy to the document model text', async () => {
  // The last step before the model: redaction of the model text only.
  const data = {
    findIdentifiers: async () => [],
  } as unknown as LocalEvidenceData;
  const { values, sources } = inputs();
  const modelFacts = dailyReportFacts(values, sources, reportZone);
  const projected = await dailyReportProviderFacts(
    data,
    values,
    modelFacts,
    new AbortController().signal,
  );
  expect(projected).toEqual(modelFacts.map(fact => ({ text: fact.modelText })));
  expect(projected[0]!.text).toMatch(/^가져온 의료 문서: /);
  expect(JSON.stringify(projected)).not.toContain(SENTINEL);
});
