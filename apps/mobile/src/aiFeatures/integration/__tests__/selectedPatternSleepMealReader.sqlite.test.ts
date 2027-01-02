import { deleteMealRows } from '@orot/storage';
import { compareHealthPattern } from '../../../healthEvidence/healthContext/healthPatternComparison';
import { eligibleHealthPatternPlans } from '../../../healthEvidence/healthContext/healthPatternEligibility';
import { confirmHealthPatternRecommendationGeneration } from '../../../healthEvidence/healthContext/healthPatternSummary';
import {
  firstMeal,
  lastMeal,
  mealPlans,
  openMealNights,
  planFor,
} from '../testSupport/selectedPatternMealNights';

test('meal and sleep records offer every meal question, and opening reads no meal, menu or photo detail', async () => {
  const f = await openMealNights();
  try {
    const traces: string[] = [];
    f.sqlite.hooks.afterStatement = sql => {
      traces.push(sql);
    };
    const summary = await f.summarize();
    f.sqlite.hooks.afterStatement = undefined;
    expect(eligibleHealthPatternPlans(summary)).toEqual(
      expect.arrayContaining(mealPlans),
    );
    expect(mealPlans).toHaveLength(10);
    const meals = traces.filter(sql => sql.includes('meal_'));
    expect(meals).toHaveLength(1);
    expect(meals[0]).not.toMatch(/meal\.id|payload_json|menu|meal_photos/u);
    expect(JSON.stringify(summary)).not.toMatch(/last-2|00:30|T15:30/u);

    for (const plan of mealPlans) {
      const { result, pairs } = await f.pairs(plan);
      const compared = compareHealthPattern(
        plan,
        result.exposure,
        result.outcome,
      );
      if (!('lower' in compared)) throw Error('Missing groups');
      const cited = new Set(
        [...compared.lower.pairs, ...compared.upper.pairs].flatMap(pair =>
          [...pair.exposureReferences, ...pair.outcomeReferences].map(
            reference => reference.evidenceId,
          ),
        ),
      );
      const offered =
        summary.status === 'ready' &&
        summary.availability.find(item => item.planId === plan.id);
      expect(offered).toMatchObject({
        comparablePairs: pairs.length,
        selectedReferenceCount: cited.size,
      });
    }
  } finally {
    f.sqlite.close();
  }
});

test('a meal after midnight but before sleep is the last meal of the evening before', async () => {
  const f = await openMealNights();
  try {
    const last = await f.pairs(lastMeal);
    expect(last.byDate['09']).toBe(24 * 60 + 30);
    expect(last.cited).toContain('last-9');
    const compared = compareHealthPattern(
      lastMeal,
      last.result.exposure,
      last.result.outcome,
    );
    // Later last meals came with 5.5, 5.5, 5.5 and 5 hours instead of 8.
    expect(compared).toMatchObject({
      status: 'difference',
      lower: { mean: 8 * 3600, pairs: { length: 4 } },
      upper: { mean: (5.5 * 3 + 5) * 900, pairs: { length: 4 } },
    });
    const bedtime = await f.pairs(
      planFor('last-recorded-meal-clock', 'bedtime-clock'),
    );
    expect(
      bedtime.pairs.find(pair => pair.exposureDate.endsWith('-09'))?.outcome,
    ).toBe(13 * 60);
  } finally {
    f.sqlite.close();
  }
});

test('days without a meal record are left out, and an early meal with no known night before it counts for neither day', async () => {
  const f = await openMealNights();
  try {
    // Evening 10 has sleep but no meal. Evening 11 has only a deleted meal.
    await f.night(10, '22:00', '06:00');
    await f.night(11, '22:00', '06:00');
    await f.meal('deleted-11', 11, '12:00');
    await f.database.transaction(async transaction => {
      await deleteMealRows(transaction, ['deleted-11']);
    });
    // No sleep was recorded for the night of the 12th.
    await f.meal('unplaced-13', 13, '00:20');
    await f.meal('dinner-13', 13, '19:00');
    await f.night(13, '23:00', '06:00');
    // The person was already asleep before this meal, so it is the 14th's own.
    await f.meal('woke-14', 14, '02:00');
    await f.meal('dinner-14', 14, '19:30');
    await f.night(14, '23:00', '06:00');
    const first = await f.pairs(firstMeal);
    const last = await f.pairs(lastMeal);
    for (const { byDate, cited } of [first, last]) {
      expect(byDate).not.toHaveProperty('10');
      expect(byDate).not.toHaveProperty('11');
      expect(cited).not.toContain('unplaced-13');
    }
    expect(first.byDate).toMatchObject({ '13': 19 * 60, '14': 2 * 60 });
    expect(last.byDate).toMatchObject({ '13': 19 * 60, '14': 19 * 60 + 30 });
  } finally {
    f.sqlite.close();
  }
});

test('nothing is offered without enough meal days, and other comparisons still skip nights that began after midnight', async () => {
  const f = await openMealNights();
  try {
    const before = await f.summarize();
    const sleepOnly =
      before.status === 'ready' &&
      before.availability.find(item =>
        item.planId.includes('asleep-duration:asleep-duration'),
      );
    // Eight nights were recorded; the one from 01:00 stays out of this one.
    expect(sleepOnly).toMatchObject({ comparablePairs: 7 });
    for (const id of ['2', '3', '4'].flatMap(d => [
      `first-${d}`,
      `last-${d}`,
    ])) {
      await f.database.transaction(async transaction => {
        await deleteMealRows(transaction, [id]);
      });
    }
    expect(await confirmHealthPatternRecommendationGeneration(before)).toBe(
      false,
    );
    const offered = eligibleHealthPatternPlans(await f.summarize());
    expect(offered.filter(plan => mealPlans.includes(plan))).toEqual([]);
    await expect(f.pairs(lastMeal)).rejects.toThrow('non-comparable');
  } finally {
    f.sqlite.close();
  }
});
