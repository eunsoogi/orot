import type { DiseaseHypothesisAnalysis } from '../../../diseaseHypotheses/types';
import { reference } from '../../../diseaseHypotheses/testSupport/taskTestSupport';
import { omitExactLegacyMedicationSections } from '../legacyHealthSummaryMedicationPresentation';

// Literal text as the removed formatter saved it. It must not be produced from
// the current catalog, or a reworded catalog would still pass.
const source = {
  topic: 'medications',
  period: {
    fromInclusive: '2026-10-01T00:00:00Z',
    toExclusive: '2026-10-03T00:00:00Z',
    timeZone: 'UTC',
  },
  medications: [
    {
      name: '합성약A',
      source: 'current_user_confirmation',
      taken: 2,
      skipped: 1,
      otherDoseRecords: 0,
      daysWithDoseRecords: 2,
      dosageInstruction: '아침 식후',
    },
    {
      name: '합성약B',
      source: 'healthkit_registration',
      taken: 0,
      skipped: 0,
      otherDoseRecords: 0,
      daysWithDoseRecords: 0,
    },
  ],
};
const period = '집계 기간 2026-10-01 ~ 2026-10-02 (UTC).';
const observed =
  '합성약A: 직접 확인한 현재 복용약, 복용 완료 2건, 건너뜀 1건, 기타 복약 기록 0건, 복약 기록 2일 기록된 복용 지시: 아침 식후.';
const doses =
  '합성약A: 복용 완료 2건, 건너뜀 1건, 기타 복약 기록 0건, 복약 기록 2일, 직접 확인한 현재 복용약 기록된 복용 지시: 아침 식후.';
const row =
  '합성약B: 건강 앱에 등록된 약, 복용 완료 0건, 건너뜀 0건, 기타 복약 기록 0건, 복약 기록 0일.';
const grouped = '건강 앱에 등록된 약: 합성약B.';
const evidence = [
  { ...reference, content: `health_context: ${JSON.stringify(source)}` },
];

function analysis(summary: string): DiseaseHypothesisAnalysis {
  const section = {
    title: '복용약',
    summary,
    supportingEvidence: [reference],
    contraryEvidence: [],
    uncertainty: '',
    missingData: [],
  };
  return {
    presentation: 'symptom_summary',
    hypotheses: [
      section,
      { ...section, title: '활동 기록', summary: '합성 활동 요약' },
    ],
  };
}

test.each([
  ['one row per medication', [period, observed, row]],
  ['dose history first', [period, doses, row]],
  ['registrations grouped last', [period, observed, grouped]],
  [
    'the older dot separators',
    [period, observed.replaceAll(', ', ' · '), row.replaceAll(', ', ' · ')],
  ],
])('recognizes the exact saved medication block: %s', (_name, lines) => {
  const saved = analysis(lines.join('\n'));
  const before = JSON.stringify(saved);
  expect(
    omitExactLegacyMedicationSections(saved, evidence).hypotheses.map(
      section => section.title,
    ),
  ).toEqual(['활동 기록']);
  expect(JSON.stringify(saved)).toBe(before);
});

test.each([
  ['an edited line', [period, observed.replace('2건', '3건'), row]],
  ['a missing medication', [period, observed]],
  ['no period', [observed, row]],
])('keeps a saved medication section with %s', (_name, lines) => {
  const saved = analysis(lines.join('\n'));
  expect(omitExactLegacyMedicationSections(saved, evidence)).toBe(saved);
});

test('keeps the section when its source is no longer available', () => {
  const saved = analysis([period, observed, row].join('\n'));
  expect(omitExactLegacyMedicationSections(saved, [])).toBe(saved);
});
