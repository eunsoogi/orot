import { hasUnsupportedDateOrValue } from '../questionFacts';
import type { VisitQuestionEvidenceItem } from '../taskContract';
import { createVisitQuestionEvidenceAliases } from '../evidenceAliases';
import {
  UNSUPPORTED_QUESTION_FACTS_REASON,
  validateVisitQuestionTaskResult,
} from '../taskValidation';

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
  for (const items of [[first, second], [aggregate]])
    expect(hasUnsupportedDateOrValue(text, items)).toBe(true);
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

const sharedClaims = [
  '12월 13일과 12월 14일 모두 혈압 160 mmHg가 기록되었습니다.',
  '12월 13일과 12월 14일 모두 혈압이 160 mmHg였습니다.',
  '12월 13일과 12월 14일 모두 혈압은 160 mmHg였어요.',
  '12월 13일과 12월 14일 모두 혈압은 160 mmHg로 같았습니다.',
  '12월 13일과 12월 14일 혈압은 둘 다 160 mmHg였습니다.',
  '12월 13일과 12월 14일의 혈압은 둘 다 160 mmHg였습니다.',
  '12월 13일과 12월 14일 모두 혈압이 160 mmHg인 기록을 확인했습니다.',
  '12월 13일과 12월 14일 모두 혈압이 160 mmHg였네요.',
  '12월 13일과 12월 14일 모두 혈압이 160 mmHg로 기록되어 있습니다.',
  'On 2026-12-13 and 2026-12-14, blood pressure was 160 mmHg each day.',
  '혈압은 160 mmHg로 12월 13일과 12월 14일 모두 같았습니다.',
  'Blood pressure was 160 mmHg on both 2026-12-13 and 2026-12-14.',
  '혈압 160 mmHg가 12월 13일과 12월 14일에 모두 기록되었습니다.',
  'Both 2026-12-13 and 2026-12-14 had blood pressure of 160 mmHg.',
  'On 2026-12-13 and 2026-12-14, blood pressure was 160 mmHg on both dates.',
] as const;
const sameAmountFirst = { ...first, content: '혈압 160 mmHg' };

test.each([
  '12월 13일부터 12월 14일까지의 기록 중 최근 혈압은 160 mmHg였습니다.',
  '12월 13일과 12월 14일 모두 합쳐 평균이 아니라 최근 혈압 160 mmHg를 참고했습니다.',
  '2026-12-13 110 mmHg and 2026-12-14 160 mmHg are both recorded.',
  '12월 13일과 12월 14일 모두 160 mmHg인 경우를 질문했습니다.',
])('preserves period and individually paired claims: %s', text => {
  expect(hasUnsupportedDateOrValue(text, [first, second])).toBe(false);
});

function validateShared(
  items: readonly VisitQuestionEvidenceItem[],
  rationale: string,
) {
  const aliases = createVisitQuestionEvidenceAliases({
    items,
    coverage: [],
    conflicts: [],
  });
  return validateVisitQuestionTaskResult(
    {
      status: 'suggestions',
      questions: [
        {
          kind: 'confirmed_fact',
          questionText: '혈압 기록을 보고 진료 계획을 조정할 필요가 있을까요?',
          rationale,
          priority: 'routine',
          evidenceIds: aliases.batch.items.map(item => item.evidenceId),
        },
      ],
    },
    { request: '다음 진료 질문', evidence: aliases.batch },
    aliases.originalOf,
  );
}

test.each(sharedClaims)('validates each cited date: %s', claim => {
  expect(hasUnsupportedDateOrValue(claim, [first, second])).toBe(true);
  expect(hasUnsupportedDateOrValue(claim, [aggregate])).toBe(true);
  expect(hasUnsupportedDateOrValue(claim, [sameAmountFirst, second])).toBe(
    false,
  );
  const rationale = `혈압 기록: ${claim}`;
  expect(validateShared([first, second], rationale)).toEqual({
    status: 'invalid',
    reason: UNSUPPORTED_QUESTION_FACTS_REASON,
  });
  const valid = validateShared([sameAmountFirst, second], rationale);
  expect(valid.status).toBe('valid');
});

const laterOnly = [
  '12월 13일과 12월 14일 모두 혈압을 확인했는데, 마지막 날에만 160 mmHg가 기록되었습니다.',
  '12월 13일과 12월 14일 모두 혈압을 확인했고 마지막 날 혈압 160 mmHg가 기록되었습니다.',
  '12월 13일과 12월 14일 모두 혈압을 확인했고 마지막 날 혈압은 160 mmHg였네요.',
  'Both 2026-12-13 and 2026-12-14 were reviewed; only the later day had a blood pressure reading of 160 mmHg.',
];

test.each(laterOnly)('does not reject a factual later reading: %s', source => {
  expect(hasUnsupportedDateOrValue(source, [first, second])).toBe(false);
});
test.each(laterOnly)(
  'reviewing two dates never grants a fabricated source: %s',
  source => {
    expect(
      validateShared(
        [record('synthetic-note', '2026-12-13', source)],
        '12월 13일 혈압 160 mmHg가 기록되었습니다.',
      ),
    ).toEqual({ status: 'invalid', reason: UNSUPPORTED_QUESTION_FACTS_REASON });
  },
);
