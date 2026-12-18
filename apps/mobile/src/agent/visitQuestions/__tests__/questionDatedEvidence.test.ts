import { hasUnsupportedDateOrValue } from '../questionFacts';
import type { VisitQuestionEvidenceItem } from '../taskContract';

function record(
  id: string,
  date: string,
  content: string,
): VisitQuestionEvidenceItem {
  return {
    sourceKind: 'personal_record',
    sourceId: id,
    sourceRevision: '1',
    evidenceId: id,
    evidenceRevision: '1',
    locator: { kind: 'structured_record', recordId: id },
    effectiveTime: date + 'T08:00:00Z',
    reviewState: 'reviewed',
    content,
  };
}

const first = record('synthetic-first', '2026-12-13', '혈압 110 mmHg');
const second = record('synthetic-second', '2026-12-14', '혈압 160 mmHg');
const aggregate = {
  ...record('synthetic-period', '2026-12-13', ''),
  locator: { kind: 'health_context_period' },
  content:
    'health_context: ' +
    JSON.stringify({
      period: { fromInclusive: '2026-12-13', toExclusive: '2026-12-15' },
      quantities: [
        {
          unit: 'mmHg',
          comparison: { previousMean: 110, recentMean: 160 },
          days: [
            { date: '2026-12-13', mean: 110 },
            { date: '2026-12-14', mean: 160 },
          ],
        },
      ],
    }),
};

test.each([
  '2026-12-13에 혈압이 160 mmHg로 나온 기록을 이번 진료에서 논의할까요?',
  '160 mmHg로 나온 2026-12-13의 혈압 기록은 어떻게 설명할까요?',
  '12월 13일 160 mmHg, 12월 14일 110 mmHg 두 기록을 같이 볼까요?',
])('keeps exact dates and values bound within a source: %s', text => {
  expect(hasUnsupportedDateOrValue(text, [first, second])).toBe(true);
  expect(hasUnsupportedDateOrValue(text, [aggregate])).toBe(true);
});

test.each([
  '2026-12-13 110 mmHg, 2026-12-14 160 mmHg 두 기록을 진료에서 같이 볼까요?',
  '12월 13일 110 mmHg, 12월 14일 160 mmHg 기록을 비교하면 좋을까요?',
  '110 mmHg였던 2026-12-13과 160 mmHg였던 2026-12-14 두 기록을 함께 확인할까요?',
  '110 mmHg로 나온 2026-12-13의 혈압 기록은 어떻게 설명할까요?',
  '혈압 160 mmHg 기록은 어떤 점을 살펴보면 좋을까요?',
  '서로 다른 두 기록을 진료에서 같이 볼까요?',
])(
  'does not block supported quantitative or qualitative multi-source content: %s',
  text => {
    expect(hasUnsupportedDateOrValue(text, [first, second])).toBe(false);
    expect(hasUnsupportedDateOrValue(text, [aggregate])).toBe(false);
  },
);

test('separates an appointment date from the date of a recorded amount', () => {
  const appointment = '2026-12-15T09:00:00Z';
  expect(
    hasUnsupportedDateOrValue(
      '12월 15일 진료에서 혈압 160 mmHg가 찍힌 기록을 같이 볼까요?',
      [second],
      appointment,
    ),
  ).toBe(false);
  expect(
    hasUnsupportedDateOrValue(
      '12월 15일 혈압 160 mmHg가 찍힌 기록을 같이 볼까요?',
      [second],
      appointment,
    ),
  ).toBe(true);
});

test('preserves decimal quantities and dotted dates and never guesses date ordering', () => {
  const prior = record('synthetic-weight-1', '2026-12-13', '체중 68.6 kg');
  const recent = record('synthetic-weight-2', '2026-12-14', '체중 69.4 kg');
  expect(
    hasUnsupportedDateOrValue(
      '2026.12.13 68.6 kg, 2026.12.14 69.4 kg 기록을 같이 볼까요?',
      [prior, recent],
    ),
  ).toBe(false);
  expect(
    hasUnsupportedDateOrValue(
      '2026.12.13 69.4 kg, 2026.12.14 68.6 kg 기록을 같이 볼까요?',
      [prior, recent],
    ),
  ).toBe(true);
});

test('month-only dated claims still cannot import the amount from another month', () => {
  const november = record('synthetic-november', '2026-11-13', '혈압 170 mmHg');
  expect(
    hasUnsupportedDateOrValue('12월의 혈압 170 mmHg 기록을 확인할까요?', [
      first,
      november,
    ]),
  ).toBe(true);
  expect(
    hasUnsupportedDateOrValue('12월의 혈압 110 mmHg 기록을 확인할까요?', [
      first,
      november,
    ]),
  ).toBe(false);
});

test('authorizes a calendar-month average from the exact owned period, not from daily or partial-period values', () => {
  const month = (toExclusive: string) => ({
    ...aggregate,
    content:
      'health_context: ' +
      JSON.stringify({
        period: {
          fromInclusive: '2026-11-30T15:00:00Z',
          toExclusive,
          timeZone: 'Asia/Seoul',
        },
        quantities: [
          {
            unit: 'mmHg',
            meanOfRecordedDailyMeans: 75,
            days: [
              { date: '2026-12-13', mean: 70 },
              { date: '2026-12-14', mean: 80 },
            ],
          },
        ],
      }),
  });
  const exact = month('2026-12-31T15:00:00Z');
  const partial = month('2026-12-30T15:00:00Z');
  const valid = '12월 평균 혈압 75 mmHg를 이번 진료에서 논의할까요?';
  expect(hasUnsupportedDateOrValue(valid, [exact])).toBe(false);
  expect(hasUnsupportedDateOrValue(valid, [partial])).toBe(true);
  expect(
    hasUnsupportedDateOrValue('12월 평균 혈압 70 mmHg를 논의할까요?', [exact]),
  ).toBe(true);
  expect(
    hasUnsupportedDateOrValue('12월 13일 혈압 75 mmHg를 논의할까요?', [exact]),
  ).toBe(true);
});
