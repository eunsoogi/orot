import { deleteMealRows, updateMeal } from '@orot/storage';
import { eligibleHealthPatternPlans } from '../../../healthEvidence/healthContext/healthPatternEligibility';
import { confirmHealthPatternRecommendationGeneration } from '../../../healthEvidence/healthContext/healthPatternSummary';
import { captureConversationSources } from '../captureConversationSources';
import {
  lastMeal,
  mealTestSignal,
  openMealNights,
} from '../testSupport/selectedPatternMealNights';
import { privateMenuName } from '../testSupport/selectedPatternMeals';

test('a new meal time retires a prepared offer while a menu edit does not', async () => {
  const f = await openMealNights();
  try {
    const edited = await f.meal('snack-3', 3, '12:00');
    const summary = await f.summarize();
    await updateMeal(f.database, { ...edited, menuItems: [] });
    expect(await confirmHealthPatternRecommendationGeneration(summary)).toBe(
      true,
    );
    await f.meal('later-3', 3, '20:00');
    expect(await confirmHealthPatternRecommendationGeneration(summary)).toBe(
      false,
    );
  } finally {
    f.sqlite.close();
  }
});

test('source pills open the exact meal and saving cites its time without reading the menu', async () => {
  const f = await openMealNights();
  try {
    const traces: string[] = [];
    f.sqlite.hooks.afterStatement = sql => {
      traces.push(sql);
    };
    const { result, pairs } = await f.pairs(lastMeal);
    const pair = pairs.find(item => item.exposureDate.endsWith('-09'))!;
    const captured = await captureConversationSources(
      [...pair.exposureReferences, ...pair.outcomeReferences],
      result.registry,
      mealTestSignal,
    );
    f.sqlite.hooks.afterStatement = undefined;
    const meals = traces.filter(sql => sql.includes('meal_'));
    expect(meals.length).toBeGreaterThan(0);
    expect(meals.join('\n')).not.toMatch(/payload_json|menu|meal_photos/u);
    expect(captured.sources[0]).toMatchObject({
      records: [{ kind: 'meal_record', id: 'last-9' }],
    });
    expect(captured.sources).toHaveLength(4);

    const reference = pair.exposureReferences[0]!;
    await expect(
      result.registry.readSource(reference, mealTestSignal),
    ).resolves.toMatchObject({
      status: 'available',
      document: {
        sourceKind: 'conversation_evidence',
        source: { kind: 'meal_record', id: 'last-9' },
        meal: { menuNames: [privateMenuName] },
      },
    });
    await f.database.transaction(async transaction => {
      await deleteMealRows(transaction, ['last-9']);
    });
    await expect(
      result.registry.readSource(reference, mealTestSignal),
    ).resolves.toMatchObject({ status: 'missing' });
  } finally {
    f.sqlite.close();
  }
});

test('nights with many sleep records are cited as one openable night each', async () => {
  const f = await openMealNights(Array<string>(12).fill('3'));
  try {
    expect(eligibleHealthPatternPlans(await f.summarize())).toContain(lastMeal);
    const { result, pairs } = await f.pairs(lastMeal);
    expect(pairs).toHaveLength(8);
    for (const pair of pairs) expect(pair.outcomeReferences).toHaveLength(1);
    // The night from 01:00 reopens under the same wider night scope.
    const late = pairs.find(pair => pair.exposureDate.endsWith('-09'))!;
    await f.meal('unrelated', 17, '12:00');
    const source = await result.registry.readSource(
      late.outcomeReferences[0]!,
      mealTestSignal,
    );
    expect(
      source.status === 'available' &&
        source.document.sourceKind === 'personal_record' &&
        source.document.records.length,
    ).toBe(12);
  } finally {
    f.sqlite.close();
  }
});
