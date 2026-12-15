import type { PatternSleepEpisode } from '../healthPatternSleepAggregate';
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

test('only switches to complete episode groups when the actual individual budget is exceeded', () => {
  expect(sleepWeekPartReferenceMode(episodes(32, 32))).toBe('individual');
  expect(sleepWeekPartReferenceMode(episodes(32, 32, 1))).toBe('episode');
  // Existing 33-member exact source cards are still valid as individual records
  // if the entire pattern fits the unchanged outer limit.
  expect(sleepWeekPartReferenceMode(episodes(33, 1))).toBe('individual');
});

test('never groups an incomplete, oversized or over-budget member set', () => {
  expect(sleepWeekPartReferenceMode(episodes(32, 33))).toBeUndefined();
  expect(
    sleepWeekPartReferenceMode(episodes(...Array<number>(65).fill(1))),
  ).toBeUndefined();
  expect(
    sleepWeekPartReferenceMode(episodes(...Array<number>(65).fill(32))),
  ).toBeUndefined();
  expect(sleepWeekPartReferenceMode(episodes(12, 0))).toBeUndefined();
  expect(sleepWeekPartReferenceMode(episodes(12, 1.5))).toBeUndefined();
});
