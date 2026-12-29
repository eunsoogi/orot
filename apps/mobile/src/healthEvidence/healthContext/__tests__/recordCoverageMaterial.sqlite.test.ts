import {
  importedDoseEvent,
  medicationDefinition,
} from '../../../../../../packages/storage/__tests__/localQueryTestSupport';
import { createRecordRepository } from '@orot/storage';
import { periodQuestionQuantityFacts } from '../../../agent/visitQuestions/periodQuestionFacts';
import {
  readCoverageMaterial,
  type Counted,
  type NamedCoverage,
} from '../testSupport/coverageMaterial';
import {
  coverageNow,
  storedDays,
  type CoverageSize,
} from '../testSupport/coverageRecords';

const note = 'unrecorded_days_are_unknown_not_zero_or_missed_doses';
const dayMs = 86_400_000;
/** Every date of `a~b`, or the one date. */
function expand(range: string) {
  const [first, last = first] = range.split('~') as [string, string?];
  const dates: string[] = [];
  for (let at = Date.parse(first); at <= Date.parse(last!); at += dayMs)
    dates.push(new Date(at).toISOString().slice(0, 10));
  return dates;
}
const period = {
  short: '2026-12-10~2026-12-23',
  dense: '2026-10-27~2026-12-23',
};
const calendar = (size: CoverageSize) => expand(period[size]);

/** Throws unless the named days are exactly the days without a stored record. */
function expectStoredDays(
  size: CoverageSize,
  kind: string,
  { firstDate, lastDate, datesWithoutRecords }: NamedCoverage,
) {
  const stored = storedDays(size).get(kind)!;
  const days = [...stored].sort();
  expect([firstDate, lastDate]).toEqual([days[0], days.at(-1)]);
  if (Array.isArray(datesWithoutRecords))
    expect(datesWithoutRecords.flatMap(expand)).toEqual(
      calendar(size).filter(date => !stored.has(date)),
    );
}

async function kinds(size: CoverageSize) {
  const { topics } = await readCoverageMaterial(size);
  return {
    topics,
    counted: [
      ...topics.measurements.quantities.map(row => [row.concept, row] as const),
      ...topics.activity.quantities.map(row => [row.concept, row] as const),
      ['sleep', topics.sleep.sleep] as const,
    ],
  };
}

test.each(['short', 'dense'] as const)(
  'names the days of every kind as they are stored, in local dates (%s)',
  async size => {
    const { counted, topics } = await kinds(size);
    expect(counted).toHaveLength(size === 'short' ? 3 : 7);
    const total = calendar(size).length;
    for (const [kind, row] of counted) {
      const stored = storedDays(size).get(kind)!.size;
      expectStoredDays(size, kind, row.recordCoverage);
      // The counts keep their names and values.
      expect(row).toMatchObject({
        recordedDays: stored,
        missingCalendarDays: total - stored,
        meanCovers: `${period[size]}, ${stored} recorded ${stored === 1 ? 'day' : 'days'}`,
      });
    }
    // A day off by one, as from a UTC date, is caught.
    const wrong = structuredClone(topics.measurements.quantities[0]!);
    expect(() =>
      expectStoredDays(size, wrong.concept, {
        ...wrong.recordCoverage,
        datesWithoutRecords: ['2026-12-10~2026-12-21'],
      }),
    ).toThrow();
  },
);

test('the short set names 2 days for steps, 13 for the heart rate and none for sleep', async () => {
  const { topics } = await kinds('short');
  expect(topics.activity.quantities[0]?.recordCoverage).toEqual({
    firstDate: '2026-12-11',
    lastDate: '2026-12-22',
    datesWithoutRecords: ['2026-12-10', '2026-12-23'],
  });
  expect(topics.measurements.quantities[0]?.recordCoverage).toEqual({
    firstDate: '2026-12-23',
    lastDate: '2026-12-23',
    datesWithoutRecords: ['2026-12-10~2026-12-22'],
  });
  expect(topics.sleep.sleep.recordCoverage).toEqual({
    firstDate: '2026-12-10',
    lastDate: '2026-12-23',
    datesWithoutRecords: 'none: every day of the period has a record',
  });
  // Only a kind with an unrecorded day says that such days are unknown.
  expect(topics.sleep.limitations).not.toContain(note);
  for (const topic of ['activity', 'measurements', 'symptoms'] as const)
    expect(topics[topic].limitations).toContain(note);
});

test('more than 8 ranges are counted and not listed', async () => {
  const { topics } = await kinds('dense');
  const workouts = topics.activity.quantities.find(
    row => row.concept === 'workout_duration',
  );
  expect(workouts).toMatchObject({ recordedDays: 28, missingCalendarDays: 30 });
  expect(workouts?.recordCoverage).toEqual({
    firstDate: '2026-10-29',
    lastDate: '2026-12-22',
    datesWithoutRecords: '30 days, spread over the period and not listed',
  });
});

test('symptoms name the days with an entry and say "no entry" for the others', async () => {
  const short = (await kinds('short')).topics.symptoms;
  expect(short.symptoms).toMatchObject({
    recordedDays: 1,
    recordCoverage: {
      firstDate: '2026-12-23',
      lastDate: '2026-12-23',
      datesWithEntry: ['2026-12-23'],
      otherDates: 'no entry',
    },
  });
  expect(short.statisticSemantics?.recordedDays).toContain(
    'does not mean that there was no symptom',
  );
  const dense = (await kinds('dense')).topics.symptoms.symptoms;
  expect(dense.recordCoverage).toEqual({
    firstDate: '2026-11-07',
    lastDate: '2026-12-23',
    datesWithEntry: '17 days, spread over the period and not listed',
    otherDates: 'no entry',
  });
});

test.each(['short', 'dense'] as const)(
  'the shortest and the longest sleep day are separate entries (%s)',
  async size => {
    const { sleep } = (await kinds(size)).topics.sleep;
    expect(sleep.shortestRecordedDay).toEqual({
      date: size === 'short' ? '2026-12-10' : '2026-10-27',
      minutes: size === 'short' ? 54 : 32,
    });
    expect(sleep.longestRecordedDay).toEqual({
      date: '2026-12-17',
      minutes: 491,
    });
    expect(JSON.stringify(sleep)).not.toMatch(/Recorded(Daily)?Date"/u);
  },
);

test('comparison weeks are ranges next to their means and counts', async () => {
  const { topics } = await kinds('short');
  expect(topics.activity.quantities[0]?.comparison).toEqual({
    method: 'mean_of_daily_sample_sums',
    previousPeriod: '2026-12-11~2026-12-15',
    recentPeriod: '2026-12-16~2026-12-22',
    previousRecordedDays: 5,
    recentRecordedDays: 7,
    previousMean: expect.any(Number),
    recentMean: expect.any(Number),
    difference: expect.any(Number),
  });
});

test('the material says what the named days mean and explains no empty list', async () => {
  const { topics } = await kinds('short');
  for (const topic of ['measurements', 'activity', 'sleep'] as const)
    expect(topics[topic].statisticSemantics?.recordedDays).toBe(
      'Days with a record, not samples. Only datesWithoutRecords have none, for this kind only; a summary without daily rows does not mean unrecorded days.',
    );
  expect(topics.medications.medications).toEqual([]);
  expect(topics.medications).not.toHaveProperty('statisticSemantics');
});

test('a medication gives its first day, last day and number of days, and lists no other day', async () => {
  const { topics } = await readCoverageMaterial('short', {
    async seed(database) {
      const records = createRecordRepository(database);
      await records.put('medication_definition', {
        ...medicationDefinition('medication-1', '2026-12-01T00:00:00Z'),
        ingestedAt: coverageNow,
      });
      // 16:00 UTC is the next day in Seoul.
      for (const [index, day] of ['11', '14', '19'].entries())
        await records.put('dose_event', {
          ...importedDoseEvent(
            `dose-${index}`,
            `2026-12-${day}T16:00:00Z`,
            'taken',
          ),
          ingestedAt: coverageNow,
        });
    },
  });
  const [medication] = topics.medications.medications;
  expect(medication).toMatchObject({
    firstDoseRecordDate: '2026-12-12',
    lastDoseRecordDate: '2026-12-20',
    daysWithDoseRecords: 3,
    taken: 3,
  });
  expect(medication).not.toHaveProperty('recordCoverage');
  expect(JSON.stringify(topics.medications)).not.toMatch(
    /datesWithout|2026-12-1[3-9]"/u,
  );
  expect(topics.medications.statisticSemantics).toHaveProperty(
    'daysWithDoseRecords',
  );
});

test.each(['short', 'dense'] as const)(
  'the compact form of Visit Questions carries the same coverage and counts (%s)',
  async size => {
    const full = (await readCoverageMaterial(size)).topics;
    const compact = (await readCoverageMaterial(size, { feature: 'visit' }))
      .topics;
    for (const topic of ['measurements', 'activity'] as const) {
      const coverage = (rows: readonly Counted[]) =>
        rows.map(row => [row.recordCoverage, row.meanCovers]);
      expect(coverage(compact[topic].quantities)).toEqual(
        coverage(full[topic].quantities),
      );
      expect(periodQuestionQuantityFacts(compact[topic])).toEqual(
        periodQuestionQuantityFacts(full[topic]),
      );
    }
    expect(compact.sleep).toEqual(full.sleep);
    expect(compact.symptoms.symptoms.recordCoverage).toEqual(
      full.symptoms.symptoms.recordCoverage,
    );
    for (const topic of ['measurements', 'sleep', 'symptoms'] as const)
      expect(compact[topic].statisticSemantics).toEqual(
        full[topic].statisticSemantics,
      );
  },
);
