import { mealFoodPortionLabel } from '../mealFoodDisplay';
import { printedMeal } from '../testSupport/printedMealCatalogFixture';

describe.each(['manual', 'registration'] as const)(
  '%s witnessed producer display',
  trigger => {
    test.each([true, false])(
      'retains the literal visible maker when the reference stores maker separately (explicit tag: %s)',
      async tagged => {
        const bare = '표준 크림 두부';
        const observed = '합성회사 ' + bare;
        const run = await printedMeal(trigger, {
          reply: [
            tagged ? observed + ' [상표=합성회사]' : observed,
            '가지',
          ].join('\n'),
          extraProducts: [
            ['literal-maker-column', bare, 3, 7500],
            ['fresh-eggplant', '가지', null, 2400, 1],
          ],
          labels: async () => [observed],
        });
        try {
          await run.run();
          const items = (await run.saved())!.meal.menuItems;
          expect(items).toMatchObject([
            {
              name: observed,
              nutritionSource: 'official_db',
              foodRef: { code: 'literal-maker-column' },
              nutrientsPerServing: { energyKcal: 22.5 },
              servingAmount: 30,
            },
            { name: '가지', foodRef: { code: 'fresh-eggplant' } },
          ]);
          expect(mealFoodPortionLabel(items[0]!)).toBe('1인분');
          expect(run.photo.requests).toHaveLength(1);
        } finally {
          run.close();
        }
      },
    );
    test('keeps the lexical number of a product name without an observed package measure', async () => {
      const name = '비타500';
      const run = await printedMeal(trigger, {
        reply: name,
        extraProducts: [['name-number', name, 3, 7500, 2, '100g', '30g']],
        labels: async () => [name],
      });
      try {
        await run.run();
        expect((await run.saved())!.meal.menuItems).toMatchObject([
          { name, foodRef: { code: 'name-number' }, servingAmount: 30 },
        ]);
      } finally {
        run.close();
      }
    });
  },
);
