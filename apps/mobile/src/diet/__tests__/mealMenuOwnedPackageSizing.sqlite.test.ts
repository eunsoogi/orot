import '../testSupport/mockMealPhotoNative';
import { searchMealFoods } from '../mealFoodSearch';
import { manualMenuItem } from '../mealEdits';
import { mealFoodPortionLabel } from '../mealFoodDisplay';
import { printedMeal } from '../testSupport/printedMealCatalogFixture';

const title = '비타500A.C.E';
const rows = [
  [
    'fixture-aa-100ml',
    title,
    17,
    5000,
    2,
    '100mL',
    '80mL',
    undefined,
    15,
    0,
    16,
  ],
  [
    'fixture-zz-200ml',
    title,
    17,
    6000,
    2,
    '200mL',
    '160mL',
    undefined,
    15,
    null,
    16,
  ],
] as const;
const rememberedMeal = {
  ...manualMenuItem('합성 이미 편집한 별식'),
  portion: 0.65,
  enteredQuantity: { value: 65, unit: 'ml' as const },
};
const expected = {
  'fixture-aa-100ml': { package: '100mL', serving: 80, kcal: 40, fiber: 0 },
  'fixture-zz-200ml': { package: '200mL', serving: 160, kcal: 96, fiber: null },
} as const;
type Code = keyof typeof expected;
const label = (weight?: string) =>
  '광동제약 ' + title + (weight ? ' ' + weight : '');
const cases = [
  'owned lower order',
  'owned first order',
  'owned jammed size',
  'model-only amount',
  'model-only compatibility amount',
  'incomplete owner',
  'foreign photo',
] as const;

describe.each(['manual', 'registration'] as const)(
  '%s owned retail size boundary',
  trigger => {
    test.each(cases)('%s', async mode => {
      let first: Code | undefined;
      let second: Code | undefined;
      const owned = mode.startsWith('owned ');
      const withModelAmount =
        mode === 'model-only amount' ||
        mode === 'model-only compatibility amount';
      // The model emits size only in the explicit negative, not in the positive.
      const f = await printedMeal(trigger, {
        reply:
          title +
          (mode === 'model-only compatibility amount'
            ? ' 200㎖'
            : withModelAmount
              ? ', 200mL'
              : ''),
        extraProducts: rows,
        menu: [rememberedMeal],
        groups: async ids => {
          if (!first || !second) throw new Error('Catalog ranking missing.');
          const size =
            expected[mode === 'owned first order' ? first : second].package;
          const amount = withModelAmount ? undefined : size;
          return [
            {
              photoId:
                mode === 'foreign photo' ? 'unowned-fixture-photo' : ids[0]!,
              complete: mode !== 'incomplete owner',
              lines: [
                mode === 'owned jammed size' && amount
                  ? label() + amount
                  : label(amount),
              ],
            },
          ];
        },
      });
      try {
        const all = await searchMealFoods(
          {
            openReference: f.openReference,
            listCustomFoods: async () => [],
          },
          title,
          'all',
        );
        const official = all
          .filter(x => x.kind === 'public')
          .map(x => x.food.code);
        const ties = official.filter((x): x is Code =>
          Object.hasOwn(expected, x),
        );
        expect(ties).toHaveLength(2);
        [first, second] = ties as [Code, Code];
        if (owned) {
          const code = mode === 'owned first order' ? first : second;
          const typed = await searchMealFoods(
            { openReference: f.openReference, listCustomFoods: async () => [] },
            label(expected[code].package.replace('mL', '㎖')),
            'all',
          );
          expect(
            typed
              .flatMap(candidate =>
                candidate.kind === 'public' ? [candidate.food.code] : [],
              )
              .slice(0, 2),
          ).toEqual([code, code === first ? second : first]);
        }
        const pre = (await f.saved())?.meal.menuItems;
        expect(pre).toEqual([rememberedMeal]);
        await f.run();
        const post = (await f.saved())?.meal.menuItems;
        const added = post?.[1];
        const aimed =
          mode === 'owned lower order' || mode === 'owned jammed size'
            ? second
            : first;
        const { serving, kcal, fiber } = expected[aimed];
        expect(post).toHaveLength(2);
        expect(post?.[0]).toEqual(rememberedMeal);
        expect(added?.enteredQuantity).toBeUndefined();
        expect(added && mealFoodPortionLabel(added)).toBe('1인분');
        const providerInput = JSON.stringify(f.photo.requests);
        expect(f.photo.requests).toHaveLength(1);
        expect(providerInput).not.toContain(rememberedMeal.name);
        expect(providerInput).not.toContain(label(expected[aimed].package));
        expect(providerInput).not.toContain(aimed);
        expect(f.packageLabelGroups).toHaveBeenCalledWith(
          f.added.photos.map(photo => photo.id),
        );
        expect(added).toMatchObject({
          portion: 1,
          foodRef: {
            code: aimed,
            kind: 'official_db',
            dataVersion: 'kr-food-2099-01-01',
          },
          nutritionSource: 'official_db',
          servingAmount: serving,
          servingUnit: 'ml',
          nutrientsPerServing: { energyKcal: kcal, fiberG: fiber },
        });
        if (owned) expect(added?.name).toContain(title);
        if (withModelAmount) expect(added?.name).toBe(title);
      } finally {
        f.close();
      }
    });
  },
);
