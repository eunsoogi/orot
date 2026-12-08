import { pairBloodPressureComponents } from '../readingPairs';

/** Synthetic components of one HealthKit correlation. */
function component(
  id: string,
  kind: 'systolic' | 'diastolic',
  effectiveAt: string,
  correlation = 'correlation-' + id,
) {
  return {
    id,
    concept: 'blood pressure ' + kind,
    effectiveAt,
    provenance: { sourceRecordIds: [correlation, id + '-sample'] },
  };
}

test('the measured time is the later instant across a midnight with mixed offsets', () => {
  const [pair] = pairBloodPressureComponents([
    // 14:59:59Z, written in +09:00, sorts after the later UTC string.
    component('s', 'systolic', '2026-12-10T23:59:59+09:00', 'tz'),
    component('d', 'diastolic', '2026-12-10T15:00:01Z', 'tz'),
  ]);
  expect(pair?.effectiveAt).toBe('2026-12-10T15:00:01Z');
});

test('the measured time is the later instant across a DST fall-back', () => {
  const [pair] = pairBloodPressureComponents([
    // 05:59:59Z before the change, 06:00:01Z after it.
    component('s', 'systolic', '2026-11-01T01:59:59-04:00', 'dst'),
    component('d', 'diastolic', '2026-11-01T01:00:01-05:00', 'dst'),
  ]);
  expect(pair?.effectiveAt).toBe('2026-11-01T01:00:01-05:00');
});

test('pairs are ordered newest first by instant, not by text', () => {
  const pairs = pairBloodPressureComponents([
    component('early-s', 'systolic', '2026-11-01T01:30:00-04:00', 'early'),
    component('early-d', 'diastolic', '2026-11-01T01:30:00-04:00', 'early'),
    component('late-s', 'systolic', '2026-11-01T01:10:00-05:00', 'late'),
    component('late-d', 'diastolic', '2026-11-01T01:10:00-05:00', 'late'),
  ]);
  expect(pairs.map(pair => pair.id)).toEqual(['late', 'early']);
});

test('a repeated component keeps the newer instant across mixed offsets', () => {
  const pairs = pairBloodPressureComponents([
    component('old', 'systolic', '2026-12-10T23:00:00+09:00', 'same'),
    component('new', 'systolic', '2026-12-10T14:30:00Z', 'same'),
    component('d', 'diastolic', '2026-12-10T14:30:00Z', 'same'),
  ]);
  const paired = pairs.find(pair => pair.systolic && pair.diastolic);
  expect(paired?.systolic?.id).toBe('new');
});
