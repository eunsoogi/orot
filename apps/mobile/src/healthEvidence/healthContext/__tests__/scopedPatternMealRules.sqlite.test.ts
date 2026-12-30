import {
  createMealTables,
  localQueryTimestampKey,
  updateMeal,
} from '@orot/storage';
import {
  fixture,
  check,
} from '../../../storage/testSupport/scopedMutationWitnessFixture';
import { seedPatternMeal } from '../../../aiFeatures/integration/testSupport/selectedPatternMeals';
import { readHealthPatternMealDays } from '../healthPatternMealAggregate';
import {
  beginPatternMembership,
  patternScopedSelection,
} from '../scopedPatternMembership';
import { armPatternRuleTest } from '../testSupport/scopedPatternRuleTestFixture';
import type { ScopedMutationRule } from '../../../storage/scopedRecordMutationWitness';

const window = {
  fromInclusive: '2035-01-01T00:00:00Z',
  toExclusive: '2035-01-03T00:00:00Z',
  timeZone: 'UTC',
};
const spans = [
  {
    date: '2035-01-01',
    fromKey: localQueryTimestampKey(window.fromInclusive),
    toKey: localQueryTimestampKey('2035-01-02T03:00:00Z'),
  },
];

test.each(['menu-only', 'time ABA', 'move outside ABA'] as const)(
  'actual stock meal timing dependency %s',
  async mode => {
    const f = await fixture();
    try {
      await f.database.transaction(createMealTables);
      const meal = await seedPatternMeal(
        f.database,
        'scoped-meal',
        '2035-01-01T18:00:00Z',
      );
      const first = await readHealthPatternMealDays(f.database, spans);
      expect(first.get('2035-01-01')).toEqual({
        first: meal.occurredAt,
        last: meal.occurredAt,
      });
      let rules: readonly ScopedMutationRule[] | undefined;
      await f.database.transaction(async tx => {
        const scope = beginPatternMembership(
          tx,
          new AbortController().signal,
          patternScopedSelection('meal', window, ['meal']),
        );
        expect(await readHealthPatternMealDays(tx, spans)).toEqual(first);
        rules = scope?.rules();
        scope?.dispose();
      });
      if (!rules) throw Error('Missing actual meal descriptor.');
      const a = await armPatternRuleTest(f.database, rules);
      if (mode === 'menu-only') {
        await updateMeal(f.database, {
          ...meal,
          menuItems: meal.menuItems.map(item => ({
            ...item,
            name: 'Synthetic revised menu',
          })),
        });
        expect(await readHealthPatternMealDays(f.database, spans)).toEqual(
          first,
        );
      } else {
        await updateMeal(f.database, {
          ...meal,
          occurredAt:
            mode === 'time ABA'
              ? '2035-01-01T19:00:00Z'
              : '2035-01-03T19:00:00Z',
        });
        expect(await readHealthPatternMealDays(f.database, spans)).not.toEqual(
          first,
        );
        await updateMeal(f.database, meal);
        expect(await readHealthPatternMealDays(f.database, spans)).toEqual(
          first,
        );
      }
      expect(await check(a, f.database)).toBe(
        mode === 'menu-only' ? 'current' : 'changed',
      );
      await a.witness.dispose();
    } finally {
      f.close();
    }
  },
);
