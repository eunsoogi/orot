import type { EvidenceReference } from '@orot/agent-runtime';
import type { HealthPatternPair } from '../../../healthEvidence/healthContext/healthPatternPairing';
import { citedPatternReferences } from '../citedPatternReferences';

const reference = (id: string): EvidenceReference => ({
  sourceKind: 'personal_record',
  sourceId: id,
  sourceRevision: '1',
  evidenceId: id,
  evidenceRevision: '1',
  locator: null,
  effectiveTime: null,
  reviewState: 'unknown',
});

/** `days` pairs of one weight and a night with the given number of records. */
function pairs(days: number, members: (day: number) => number, group = true) {
  const register = jest.fn((day: number) => reference(`night-${day}`));
  const value = Array.from({ length: days }, (_, day): HealthPatternPair => {
    const count = members(day);
    return {
      exposureDate: `night ${day}`,
      outcomeDate: `day ${day}`,
      exposure: day,
      outcome: day,
      exposureReferences: Array.from({ length: count }, (_member, index) =>
        reference(`sleep-${day}-${index}`),
      ),
      outcomeReferences: [reference(`weight-${day}`)],
      ...(group && count > 1
        ? { exposureDayReference: () => register(day) }
        : {}),
    };
  });
  return { value, register };
}

test('64 sources stay one per record and register no day source', () => {
  const { value, register } = pairs(16, () => 3);
  const cited = citedPatternReferences(value)!;
  expect(cited).toHaveLength(64);
  expect(cited[0]!.evidenceId).toBe('sleep-0-0');
  expect(register).not.toHaveBeenCalled();
});

test('above 64, only a day with several records is cited as one source', () => {
  const { value, register } = pairs(16, day => (day === 0 ? 1 : 4));
  const cited = citedPatternReferences(value)!;
  expect(cited).toHaveLength(32);
  expect(cited.slice(0, 3).map(item => item.evidenceId)).toEqual([
    'sleep-0-0',
    'weight-0',
    'night-1',
  ]);
  expect(register).toHaveBeenCalledTimes(15);
});

test('one series on both sides is cited once a day', () => {
  const { value, register } = pairs(56, () => 2);
  const series = value.map(pair => ({
    ...pair,
    outcomeReferences: pair.exposureReferences,
    outcomeDayReference: pair.exposureDayReference,
  }));
  expect(citedPatternReferences(series)).toHaveLength(56);
  expect(register).toHaveBeenCalledTimes(56);
});

test('a day that no source can open, or a period over 8 weeks, gives no sources', () => {
  expect(citedPatternReferences(pairs(16, () => 4, false).value)).toBe(
    undefined,
  );
  expect(citedPatternReferences(pairs(56, () => 1).value)).toHaveLength(112);
  expect(citedPatternReferences(pairs(57, () => 1).value)).toBe(undefined);
});
