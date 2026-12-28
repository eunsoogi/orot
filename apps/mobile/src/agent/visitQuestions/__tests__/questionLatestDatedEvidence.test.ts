import { createVisitQuestionEvidenceAliases } from '../evidenceAliases';
import { unsupportedDateOrValueKind } from '../questionFacts';
import type { VisitQuestionEvidenceItem } from '../taskContract';

const period = {
  fromInclusive: '2026-10-01T00:00:00+09:00',
  toExclusive: '2026-10-05T00:00:00+09:00',
  timeZone: 'Asia/Seoul',
};
const primary = {
  concept: 'body_mass',
  unit: 'kg',
  latest: { amount: 72.4, occurredAt: '2026-10-03T16:00:00.000Z' },
};
const anotherSeries = {
  concept: 'body_mass',
  unit: 'kg',
  latest: { amount: 69.2, occurredAt: '2026-10-02T16:00:00.000Z' },
};
function summary(
  quantities = [primary, anotherSeries],
  window = period,
): VisitQuestionEvidenceItem {
  return {
    evidenceId: 'synthetic-period',
    evidenceRevision: '1',
    sourceKind: 'personal_record',
    sourceId: 'synthetic-period',
    sourceRevision: '1',
    effectiveTime: null,
    reviewState: 'reviewed',
    locator: { kind: 'health_context_period' },
    content:
      'health_context: ' +
      JSON.stringify({ topic: 'measurements', period: window, quantities }),
  };
}

test.each([
  '2026-10-04에 기록된 체중 72.4 kg을 진료에서 볼까요?',
  '10월 4일에 기록된 체중 72.4 kg을 진료에서 볼까요?',
  '10월 3일 69.2 kg 기록을 진료에서 살펴볼까요?',
  '최근 체중 기록 72.4 kg을 진료에서 살펴볼까요?',
])(
  'accepts the exact cited latest observation and preserves amount-only claims: %s',
  text => {
    expect(unsupportedDateOrValueKind(text, [summary()])).toBeUndefined();
  },
);

test.each([
  '2026-10-03 체중 72.4 kg 기록을 진료에서 볼까요?',
  '10월 4일 체중 69.2 kg 기록을 진료에서 볼까요?',
  '10월 5일 72.4 kg 기록을 진료에서 볼까요?',
  '10월 4일 72.4 기록을 진료에서 볼까요?',
  '10월 평균 72.4 kg을 진료에서 볼까요?',
])(
  'denies borrowing the UTC date, a different series date or a window date: %s',
  text => {
    expect(unsupportedDateOrValueKind(text, [summary()])).toBe('date');
  },
);

test('rejects a date outside the exact window, an invalid zone and a zone-free latest reading', () => {
  const text = '10월 4일 72.4 kg 기록을 진료에서 살펴볼까요?';
  expect(
    unsupportedDateOrValueKind(text, [
      summary([primary], { ...period, toExclusive: primary.latest.occurredAt }),
    ]),
  ).toBe('date');
  expect(
    unsupportedDateOrValueKind(text, [
      summary([primary], { ...period, timeZone: 'invalid-zone' }),
    ]),
  ).toBe('date');
  expect(
    unsupportedDateOrValueKind(text, [
      summary([
        {
          ...primary,
          latest: {
            ...primary.latest,
            occurredAt: '2026-10-03T16:00:00.000',
          },
        },
      ]),
    ]),
  ).toBe('date');
});

test('an opaque model alias has dated observation authority only through its current original', () => {
  const text = '10월 4일 72.4 kg 기록을 진료에서 살펴볼까요?';
  const { batch, originalOf } = createVisitQuestionEvidenceAliases({
    items: [summary()],
    coverage: [],
    conflicts: [],
  });
  expect(batch.items[0]?.locator).toMatchObject({
    kind: 'opaque_evidence_reference',
  });
  expect(unsupportedDateOrValueKind(text, batch.items)).toBe('date');
  expect(
    unsupportedDateOrValueKind(text, batch.items, undefined, originalOf),
  ).toBeUndefined();
});
