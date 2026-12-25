import { readCoverageMaterial } from '../../../healthEvidence/healthContext/testSupport/coverageMaterial';
import type { CoverageSize } from '../../../healthEvidence/healthContext/testSupport/coverageRecords';
import { hasUnsupportedDateOrValue } from '../questionFacts';
import type { VisitQuestionEvidenceItem } from '../taskContract';
import { validateVisitQuestionTaskResult } from '../taskValidation';

const item = (content: string): VisitQuestionEvidenceItem => ({
  sourceKind: 'personal_record',
  sourceId: 'source-1',
  sourceRevision: '1',
  evidenceId: 'evidence-1',
  evidenceRevision: '1',
  // A clarification is checked against the form that the model received.
  locator: { kind: 'opaque_evidence_reference', id: 'evidence-1' },
  effectiveTime: null,
  reviewState: 'unknown',
  content,
});
const synthetic = (facts: object) =>
  item(
    `health_context: ${JSON.stringify({
      period: {
        fromInclusive: '2026-11-28T15:00:00Z',
        toExclusive: '2026-12-31T15:00:00Z',
        timeZone: 'Asia/Seoul',
      },
      ...facts,
    })}`,
  );
const heartRate = async (size: CoverageSize) => {
  const { batch } = await readCoverageMaterial(size, { feature: 'visit' });
  return item(batch.items[1]!.content);
};
const clarified = (message: string, evidence: VisitQuestionEvidenceItem) =>
  validateVisitQuestionTaskResult(
    { status: 'needs_clarification', message },
    {
      request: '다음 진료 질문',
      evidence: { items: [evidence], coverage: [], conflicts: [] },
    },
  );
const kept = (message: string) => ({
  status: 'valid',
  value: { status: 'needs_clarification', message },
});

// The material writes 10 to 22 December as one range without a heart rate.
test.each([
  '2026-12-18 기록에서 심박수가 확인되지 않았어요. 진료에서 확인해도 될까요?',
  '12월 14일 심박수 기록이 없어요. 그날 재신 값이 있을까요?',
  '2026년 12월 10일과 2026년 12월 22일에는 심박수 기록이 없어요. 재신 값이 있을까요?',
])('a clarification can name a day inside a range: %s', async message => {
  const evidence = await heartRate('short');
  expect(evidence.content).toContain('"2026-12-10~2026-12-22"');
  expect(clarified(message, evidence)).toEqual(kept(message));
  expect(hasUnsupportedDateOrValue(message, [evidence])).toBe(false);
});

test.each([
  ['a day before the period', '2026-12-09 심박수 기록이 없어요. 있을까요?'],
  ['a day after the period', '2026-12-24 심박수 기록이 없어요. 있을까요?'],
  ['the same day of another year', '2025-12-18 심박수 기록이 있을까요?'],
  ['another month', '11월 심박수 기록이 있을까요?'],
  ['a value on a day without a record', '2026-12-18 심박수가 78회/분이었나요?'],
  ['the same without a year', '12월 18일 심박수 78회/분을 확인할까요?'],
  ['a value before such a day', '심박수 78회/분이던 2026-12-18을 확인할까요?'],
  [
    'a value shared by two days',
    '2026-12-18과 2026-12-23 모두 심박수 78회/분으로 기록되었어요. 맞을까요?',
  ],
  ['a value that no record holds', '2026-12-18 기록이 없어요. 99회/분일까요?'],
])('still refuses %s', async (_name, message) => {
  const evidence = await heartRate('short');
  expect(clarified(message, evidence)).not.toEqual(kept(message));
  expect(hasUnsupportedDateOrValue(message, [evidence])).toBe(true);
});

test('days that the material does not name stay refused', async () => {
  const evidence = await heartRate('dense');
  // The two comparison weeks are named, as they were day by day before.
  expect(
    hasUnsupportedDateOrValue('2026-12-12 기록을 볼까요?', [evidence]),
  ).toBe(false);
  // Inside the read period only. The mean names that period, not this day.
  expect(
    hasUnsupportedDateOrValue('2026-11-20 기록을 볼까요?', [evidence]),
  ).toBe(true);
});

test('a kind without any record names every local day of the period', () => {
  const evidence = synthetic({
    sleep: {
      recordCoverage: { datesWithoutRecords: 'every day of the period' },
    },
  });
  const refused = (text: string) => hasUnsupportedDateOrValue(text, [evidence]);
  for (const day of ['2026-11-29', '2026-11-30', '12월 31일', '2026년 12월'])
    expect(refused(`${day} 수면 기록이 없어요. 있을까요?`)).toBe(false);
  for (const day of ['2026-11-27', '2027-01-01', '11월 31일', '2027년 1월'])
    expect(refused(`${day} 수면 기록이 없어요. 있을까요?`)).toBe(true);
  expect(refused('2026-12-05에 7시간 잤나요?')).toBe(true);
});

test('only the range fields of the health material name days', () => {
  const range = '2026-12-01~2026-12-20';
  const text = '2026-12-10 기록을 볼까요?';
  const symptoms = synthetic({
    symptoms: { recordCoverage: { datesWithEntry: [range] } },
  });
  expect(hasUnsupportedDateOrValue(text, [symptoms])).toBe(false);
  const refused = [
    synthetic({ quantities: [{ meanCovers: `${range}, 20 recorded days` }] }),
    synthetic({ symptoms: { latest: [{ description: range }] } }),
    item(`note: ${JSON.stringify({ datesWithoutRecords: [range] })}`),
    { ...symptoms, sourceKind: 'reviewed_memory' as const },
  ];
  for (const evidence of refused)
    expect(hasUnsupportedDateOrValue(text, [evidence])).toBe(true);
});
