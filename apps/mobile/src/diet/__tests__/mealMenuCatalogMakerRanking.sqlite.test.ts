import { catalogSimilarity } from '../mealMenuCatalogSimilarity';
import { mealFoodPortionLabel } from '../mealFoodDisplay';
import { manualMenuItem } from '../mealEdits';
import {
  printedMeal,
  searchPrintedFixtureFoods,
} from '../testSupport/printedMealCatalogFixture';

const milk = '빙그레 바나나맛우유';
const makers = [
  ['factory-milk', milk, 11, 13000],
  ['retail-milk', milk, 9, 7200],
] as const;
const eggplant = ['fresh-eggplant', '가지', null, 2400, 1] as const;
const triggers = ['manual', 'registration'] as const;
const menuVersion = 'kr-food-2099-01-01';

describe.each(triggers)('%s multi-maker reference selection', trigger => {
  test.each(['admitted exact label', 'ordinary catalog'] as const)(
    'uses the highest compatible similarity instead of vetoing multiple makers: %s',
    async lane => {
      const old = {
        ...manualMenuItem('기존 기록'),
        enteredQuantity: { value: 76, unit: 'ml' as const },
      };
      const printed = lane === 'admitted exact label';
      const run = await printedMeal(trigger, {
        reply: printed ? milk : [milk, '가지'].join('\n'),
        extraProducts: [...makers, eggplant],
        labels: async () => [printed ? milk : '별도 표시 문구'],
        menu: [old],
      });
      try {
        await run.run();
        const items = (await run.saved())!.meal.menuItems;
        expect(items[0]).toEqual(old);
        expect(items[1]).toMatchObject({
          name: milk,
          foodRef: {
            code: 'retail-milk',
            dataVersion: menuVersion,
            kind: 'official_db',
          },
          nutrientsPerServing: { energyKcal: 21.6 },
          portion: 1,
        });
        expect(mealFoodPortionLabel(items[1]!)).toBe('1인분');
        if (!printed)
          expect(items[2]?.foodRef).toMatchObject({ code: eggplant[0] });
        expect(run.photo.requests).toHaveLength(1);
      } finally {
        run.close();
      }
    },
  );
  test.each([
    [true, false],
    [false, false],
    [true, true],
    [false, true],
  ] as const)(
    'equal All similarity follows search order (OCR echo %s, reversed %s)',
    async (echo, reverse) => {
      const name = '합성 검증두부';
      const pair = [
        ['tie-first', name, 3, 7500],
        ['tie-second', name, 4, 9000],
      ] as const;
      const expected = reverse ? pair[1] : pair[0];
      const run = await printedMeal(trigger, {
        reply: [name, '가지'].join('\n'),
        extraProducts: [...(reverse ? [...pair].reverse() : pair), eggplant],
        labels: async () => (echo ? [name] : []),
      });
      try {
        expect((await searchPrintedFixtureFoods(run, name))[0]).toMatchObject({
          food: { code: expected[0] },
        });
        await run.run();
        const entries = (await run.saved())!.meal.menuItems;
        expect(entries).toMatchObject([
          {
            name,
            foodRef: { kind: 'official_db', code: expected[0] },
            nutrientsPerServing: { energyKcal: reverse ? 27 : 22.5 },
            portion: 1,
          },
          { name: '가지', foodRef: { code: eggplant[0] } },
        ]);
        expect(entries[0]?.enteredQuantity).toBeUndefined();
      } finally {
        run.close();
      }
    },
  );
  test('a weaker maker with another pack size does not block a stronger named product', async () => {
    const run = await printedMeal(trigger, {
      reply: milk,
      extraProducts: [
        [...makers[0], 2, '100g', '30g'],
        [...makers[1], 2, '200g', '30g'],
      ],
      labels: async () => [milk],
    });
    try {
      await run.run();
      expect((await run.saved())!.meal.menuItems).toMatchObject([
        {
          name: milk,
          foodRef: { code: 'retail-milk' },
          portion: 1,
          servingAmount: 30,
        },
      ]);
    } finally {
      run.close();
    }
  });

  test('keeps an unobserved producer out of the visible name while linking the best reference', async () => {
    const detected = '검증두부';
    const labeled = '푸른샘 검증두부';
    const run = await printedMeal(trigger, {
      reply: [detected, '가지'].join('\n'),
      extraProducts: [['qualified-tofu', labeled, 5, 7000], eggplant],
      labels: async () => [],
    });
    try {
      await run.run();
      expect((await run.saved())!.meal.menuItems).toMatchObject([
        {
          name: detected,
          foodRef: { code: 'qualified-tofu' },
          nutrientsPerServing: { energyKcal: 21 },
        },
        { name: '가지', foodRef: { code: eggplant[0] } },
      ]);
    } finally {
      run.close();
    }
  });

  test('retains a producer confirmed by the printed title and tagged reply', async () => {
    const detected = '검증두부';
    const labeled = '푸른샘 검증두부';
    const run = await printedMeal(trigger, {
      reply: [detected + ' [상표=푸른샘]', '가지'].join('\n'),
      extraProducts: [['qualified-tofu', labeled, 5, 7000], eggplant],
      labels: async () => [labeled],
    });
    try {
      await run.run();
      expect((await run.saved())!.meal.menuItems).toMatchObject([
        { name: labeled, foodRef: { code: 'qualified-tofu' } },
        { name: '가지', foodRef: { code: eggplant[0] } },
      ]);
    } finally {
      run.close();
    }
  });
});

describe.each(['manual', 'registration'] as const)(
  '%s printed snack spelling',
  trigger => {
    test('uses the highest eligible maker across nonexact catalog titles', async () => {
      const recognized = '검증합성부드러운현미인절미';
      const strongest = [
        'strong-nonexact',
        recognized + ' 간식',
        3,
        36500,
      ] as const;
      const weaker = [
        'weak-nonexact',
        recognized + ' 한입팩',
        4,
        41000,
      ] as const;
      const conflicting = [
        'wrong-carrier',
        recognized + '맛 젤리',
        6,
        83000,
      ] as const;
      const fixture = await printedMeal(trigger, {
        reply: recognized,
        extraProducts: [weaker, conflicting, strongest],
        labels: async () => [],
      });
      try {
        const source = await fixture.openReference();
        const rows = await source.search(recognized);
        const winner = rows.find(food => food.code === strongest[0])!;
        const other = rows.find(food => food.code === weaker[0])!;
        expect(winner.name).not.toBe(recognized);
        expect(other.name).not.toBe(recognized);
        expect(winner.manufacturer).not.toBe(other.manufacturer);
        expect(catalogSimilarity(recognized, winner)).toBeGreaterThan(
          catalogSimilarity(recognized, other),
        );
        expect(catalogSimilarity(recognized, other)).toBeGreaterThan(0);
        await fixture.run();
        const item = (await fixture.saved())?.meal.menuItems[0];
        expect(item).toMatchObject({
          foodRef: { kind: 'official_db', code: strongest[0] },
          nutrientsPerServing: { energyKcal: 109.5 },
        });
        expect(item?.enteredQuantity).toBeUndefined();
      } finally {
        fixture.close();
      }
    });
  },
);
