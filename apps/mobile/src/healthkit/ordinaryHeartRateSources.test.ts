import { heartRatePreviewSeries } from './heartRatePreviewSeries';

test('ordinary Records preview shows one daily range with all exact distinct readings', () => {
  const points = [
    { id: 'first', effectiveAt: '2026-10-14T12:00:00Z', amount: 60 },
    { id: 'second', effectiveAt: '2026-10-14T13:00:00Z', amount: 100 },
  ];
  const result = heartRatePreviewSeries(
    'count/min',
    [...points, points[0]!],
    new Map(),
    false,
    true,
    true,
  );
  expect(result).toHaveLength(1);
  expect(result[0]?.points[0]).toMatchObject({
    value: 80,
    range: { minimum: 60, maximum: 100, samples: 2 },
  });
  expect(
    heartRatePreviewSeries('count/min', points, new Map(), false),
  ).toHaveLength(2);
});
