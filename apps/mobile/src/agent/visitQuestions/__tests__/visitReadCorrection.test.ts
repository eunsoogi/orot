import type { EvidenceSearchTool } from '@orot/agent-runtime';
import { HEALTH_CONTEXT_TOPICS } from '../../../healthEvidence/healthContext/types';
import { withVisitPeriodCorrection } from '../visitReadCorrection';

const tool = { id: 'local-health-context' } as EvidenceSearchTool;
/** The rule for the read that replaces a refused one, or undefined for none. */
const correction = (rejected: unknown, buttonDays?: number) =>
  withVisitPeriodCorrection(tool, buttonDays)!.nativeArgumentCorrection!(
    rejected as never,
  );
const window = (from: string, to: string, timeZone = 'UTC') => ({
  fromInclusive: from,
  toExclusive: to,
  timeZone,
});
const impossible = {
  topics: ['sleep'],
  window: window('2026-09-31T00:00:00Z', '2026-10-05T00:00:00Z'),
};

beforeEach(() => jest.useFakeTimers({ now: new Date('2026-10-07T04:00:00Z') }));
afterEach(() => jest.useRealTimers());

test.each([
  ['the same period with a real date', '2026-10-01', '2026-10-05', true],
  ['the last day of the named month', '2026-09-30', '2026-10-05', true],
  ['an earlier start', '2026-09-29', '2026-10-05', false],
  ['a later end', '2026-10-01', '2026-10-06', false],
])('checks %s', (_name, from, to, accepted) => {
  const accept = correction(impossible)!;
  const next = window(`${from}T00:00:00Z`, `${to}T00:00:00Z`);
  expect(accept({ topics: ['sleep'], window: next })).toBe(accepted);
  expect(
    accept({ topics: ['sleep'], period: { mode: 'explicit', window: next } }),
  ).toBe(accepted);
});

test('never adds a record type, a longer period or a changed value condition', () => {
  const accept = correction({ topics: ['sleep', 'unknown'], days: 7.5 })!;
  expect(accept({ topics: ['sleep'], days: 7 })).toBe(true);
  expect(accept({ topics: ['sleep', 'medications'], days: 7 })).toBe(false);
  expect(accept({ topics: ['sleep'], days: 8 })).toBe(false);
  expect(accept({ topics: ['sleep'] })).toBe(false);
  expect(accept({ topics: ['sleep'], days: 7, numeric: { value: 1 } })).toBe(
    false,
  );
  expect(accept.guidance).toContain('Use only these topics: sleep.');
});

test.each([
  ['an unknown topic', { topics: ['everything'], days: 7 }],
  [
    'two periods at once',
    { topics: ['sleep'], days: 7, window: impossible.window },
  ],
  ['no readable period', { topics: ['sleep'], days: 'recent' }],
  ['a value that is not an object', 'sleep'],
])('ends a composer read with %s instead of guessing', (_name, rejected) => {
  expect(correction(rejected)).toBeUndefined();
});

test('limits an unnamed part to the period that the button owns', () => {
  const accept = correction({ topics: ['everything'], days: 'recent' }, 30)!;
  expect(accept({ topics: [...HEALTH_CONTEXT_TOPICS], days: 30 })).toBe(true);
  expect(accept({ topics: ['sleep'], days: 31 })).toBe(false);
  expect(accept({ topics: ['sleep'] })).toBe(false);
});
