import type { HealthPatternPlan } from '../../../healthEvidence/healthContext/healthPatternCatalog';
import { MAX_SELECTED_HEALTH_PATTERN_REFERENCES } from '../../../healthEvidence/healthContext/healthPatternEligibility';
import { openDailyPatterns } from '../testSupport/dailyPatternRun';
import {
  recordKind,
  recordsByDay,
} from '../testSupport/selectedPatternDailyRecords';

jest.setTimeout(60_000);

/** One question for every pair of record kinds, day rule and split. */
function representatives(plans: readonly HealthPatternPlan[]) {
  return [
    ...new Map(
      plans.map(plan => [
        [
          recordKind(plan.exposure),
          recordKind(plan.outcome),
          plan.alignment,
          plan.group,
        ].join(),
        plan,
      ]),
    ).values(),
  ];
}

/** 56 complete days hold 56 same-day pairs, but only 55 whole nights and 55
 * next days. A median split leaves out the middle day of those 55. */
function comparableDays(plan: HealthPatternPlan) {
  if (plan.group === 'weekday_vs_weekend_observed')
    return recordKind(plan.outcome) === 'sleep' ? 55 : 56;
  return plan.alignment === 'same_civil_day' ? 56 : 54;
}

test('8 weeks of daily records keep every question, count every day and open every counted record', async () => {
  const f = await openDailyPatterns();
  try {
    const traces: string[] = [];
    f.sqlite.hooks.afterStatement = sql => {
      traces.push(sql);
    };
    const [two, four, eight] = [
      await f.offered(2),
      await f.offered(4),
      await f.offered(8),
    ];
    f.sqlite.hooks.afterStatement = undefined;
    // Changing the period reads no selected record and starts no model.
    expect(traces.join('\n')).not.toContain('member.value');
    expect(f.generate).not.toHaveBeenCalled();
    expect(four).toEqual(expect.arrayContaining([...two]));
    expect(eight).toEqual(expect.arrayContaining([...four]));

    const plans = representatives(eight);
    expect(plans.length).toBeGreaterThanOrEqual(30);
    const openedPairs = new Set<string>();
    let largest = 0;
    for (const plan of plans) {
      // Both directions of a pair cite the same kinds of source. Open all of
      // them for the first direction only, which keeps this test short.
      const pair = [recordKind(plan.exposure), recordKind(plan.outcome)]
        .sort()
        .join();
      const open = !openedPairs.has(pair);
      openedPairs.add(pair);
      const { result, opened } = await f.compare(plan, 8, open);
      const { comparison } = result;
      if (comparison.status === 'observed') throw Error(plan.id);
      const counted = comparison.lower.count + comparison.upper.count;
      expect([plan.id, counted]).toEqual([plan.id, comparableDays(plan)]);
      largest = Math.max(largest, result.references.length);
      if (!open) continue;
      const kinds = recordsByDay(opened);
      expect(kinds.size).toBe(plan.exposure === plan.outcome ? 1 : 2);
      for (const [kind, days] of kinds) {
        expect([plan.id, kind, days.size]).toEqual([plan.id, kind, counted]);
        for (const [day, records] of days)
          expect(records).toBe(
            kind === 'night'
              ? 3
              : kind === 'workout'
                ? 1 + (day % 2)
                : kind === 'steps'
                  ? 2
                  : 1,
          );
      }
    }
    expect(largest).toBe(MAX_SELECTED_HEALTH_PATTERN_REFERENCES);
    // Ids, dates and the number of days stay in the app.
    const requests = f.generate.mock.calls.map(([request]) =>
      JSON.stringify(request.messages),
    );
    expect(requests).toHaveLength(plans.length);
    expect(requests.join('\n')).not.toMatch(
      /(?:night|workout|steps|weight|meal-last)-\d|selected-pattern-(?:sleep|steps|workouts)|count/u,
    );
  } finally {
    f.sqlite.close();
  }
});
