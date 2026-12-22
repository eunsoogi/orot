import type { PatternSleepEpisode } from '../healthPatternSleepAggregate';
import { selectedPatternMemberLimit } from '../healthPatternMemberLimit';
import { sleepWeekPartReferenceMode } from '../healthPatternSleepWeekParts';

const episodes = (...counts: number[]): PatternSleepEpisode[] =>
  counts.map((memberCount, index) => ({
    wakeDate: String(index + 1),
    bedtimeDate: String(index),
    onsetKey: String(index),
    bedtime: 0,
    wake: 0,
    asleepSeconds: 1,
    memberCount,
  }));

const mode = (nights: readonly PatternSleepEpisode[], companions?: number) =>
  sleepWeekPartReferenceMode(nights, 2048, companions);

test('only switches to complete episode groups when the actual individual budget is exceeded', () => {
  expect(mode(episodes(32, 32))).toBe('individual');
  expect(mode(episodes(32, 32, 1))).toBe('episode');
  // Existing 33-member exact source cards are still valid as individual records
  // if the entire pattern fits the unchanged outer limit.
  expect(mode(episodes(33, 1))).toBe('individual');
});

test('a long night or 8 weeks of nights with a meal each still group', () => {
  expect(mode(episodes(32, 33))).toBe('episode');
  const nights = episodes(...Array<number>(56).fill(3));
  expect(mode(nights)).toBe('episode');
  expect(mode(nights, 56)).toBe('episode');
  expect(mode(nights, 57)).toBeUndefined();
});

test('never groups an incomplete or over-budget member set', () => {
  expect(mode(episodes(...Array<number>(65).fill(32)))).toBeUndefined();
  expect(mode(episodes(12, 0))).toBeUndefined();
  expect(mode(episodes(12, 1.5))).toBeUndefined();
});

test('the record limit keeps the same daily allowance in every period', () => {
  const toExclusive = '2035-02-26T00:00:00Z';
  const limit = (days: number) =>
    selectedPatternMemberLimit({
      fromInclusive: new Date(
        Date.parse(toExclusive) - days * 86_400_000,
      ).toISOString(),
      toExclusive,
      timeZone: 'UTC',
    });
  expect([7, 14, 28, 56].map(limit)).toEqual([2048, 2048, 4096, 8192]);
});
