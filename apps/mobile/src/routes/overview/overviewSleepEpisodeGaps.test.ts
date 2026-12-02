import {
  fillLatestSleepEpisodeGaps,
  type OverviewSleepEpisode,
} from './overviewSleepEpisode';

test('adds only a deduplicated nonconflicting stage inside the admitted night', () => {
  const m = 60_000;
  const primary: OverviewSleepEpisode = {
    from: 0,
    to: 240 * m,
    asleepMinutes: 150,
    intervals: [
      { start: 0, end: 90 * m, stage: 'core' },
      { start: 180 * m, end: 240 * m, stage: 'rem' },
    ],
  };
  const filled = fillLatestSleepEpisodeGaps(primary, 'primary', [
    { source: 'other', start: 90 * m, end: 120 * m, stage: 'deep' },
    { source: 'copied', start: 90 * m, end: 120 * m, stage: 'deep' },
    { source: 'other', start: 120 * m, end: 155 * m, stage: 'awake' },
    { source: 'third', start: 140 * m, end: 155 * m, stage: 'core' },
    { source: 'third', start: 175 * m, end: 185 * m, stage: 'deep' },
    { source: 'other', start: 240 * m, end: 250 * m, stage: 'core' },
  ]);
  expect(filled.asleepMinutes).toBe(180);
  expect(filled.to).toBe(primary.to);
  expect(filled.intervals).toEqual([
    primary.intervals[0],
    { start: 90 * m, end: 120 * m, stage: 'deep' },
    primary.intervals[1],
  ]);
});
