import { mealFoodPortionLabel } from '../mealFoodDisplay';
import { manualMenuItem } from '../mealEdits';
import { printedMeal } from '../testSupport/printedMealCatalogFixture';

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
  test.each([true, false])(
    'equal compatible makers use the stable catalog tier/order (exact OCR echo: %s)',
    async echo => {
      const name = '합성 검증두부';
      const run = await printedMeal(trigger, {
        reply: [name, '가지'].join('\n'),
        extraProducts: [
          ['tie-first', name, 3, 7500],
          ['tie-second', name, 4, 9000],
          eggplant,
        ],
        labels: async () => (echo ? [name] : []),
      });
      try {
        await run.run();
        expect((await run.saved())!.meal.menuItems).toMatchObject([
          {
            name,
            foodRef: { code: 'tie-first', dataVersion: menuVersion },
            nutrientsPerServing: { energyKcal: 22.5 },
          },
          { name: '가지', foodRef: { code: eggplant[0] } },
        ]);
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
  test('equally strong products with different unobserved weights remain unresolved', async () => {
    const name = '합성 검증두부';
    const run = await printedMeal(trigger, {
      reply: name,
      extraProducts: [
        ['weight-100', name, 3, 7500, 2, '100g', '30g'],
        ['weight-200', name, 4, 9000, 2, '200g', '30g'],
      ],
      labels: async () => [name],
    });
    try {
      await run.run();
      expect((await run.saved())!.meal.menuItems).toMatchObject([
        { name, foodRef: null, nutrientsPerServing: { energyKcal: null } },
      ]);
    } finally {
      run.close();
    }
  });

  test.each([
    [' 100g', 'split'],
    [' (100g)', 'split'],
    [' （100g）', 'split'],
    [' 100g', 'stored'],
    [' (100g)', 'stored'],
    [' （100g）', 'mixed'],
  ] as const)(
    'literal printed weight disqualifies a stronger product with a different weight: %s (%s)',
    async (amount, shape) => {
      const title = shape === 'split' ? milk : milk + ' 100g';
      const run = await printedMeal(trigger, {
        reply: milk,
        extraProducts: [
          ['sized-factory', title, 11, 13000, 2, '100g', '30g'],
          [
            'sized-retail',
            shape === 'stored' ? title : milk,
            9,
            7200,
            2,
            '200g',
            '30g',
          ],
        ],
        labels: async () => [milk + amount],
      });
      try {
        await run.run();
        expect((await run.saved())!.meal.menuItems).toMatchObject([
          {
            name: milk,
            foodRef: { code: 'sized-factory' },
            portion: 1,
            servingAmount: 30,
            servingUnit: 'g',
          },
        ]);
      } finally {
        run.close();
      }
    },
  );

  test.each([
    'unmatched size',
    'one-photo conflict',
    'two-photo conflict',
  ] as const)(
    'does not guess a SKU when the admitted weight evidence is unresolved: %s',
    async mode => {
      const measures =
        mode === 'unmatched size' ? ['150g'] : ['100g', '(200g)'];
      const split = mode === 'two-photo conflict';
      const run = await printedMeal(trigger, {
        reply: milk,
        extraProducts: [
          ['small-milk', milk, 11, 13000, 2, '100g', '30g'],
          ['large-milk', milk, 9, 7200, 2, '200g', '30g'],
        ],
        photos: split ? 2 : 1,
        groups: async ids =>
          ids.map((photoId, index) => ({
            photoId,
            complete: true,
            lines: (split ? [measures[index]!] : measures).map(
              amount => milk + ' ' + amount,
            ),
          })),
      });
      try {
        await run.run();
        expect((await run.saved())!.meal.menuItems).toMatchObject([
          {
            name: milk,
            foodRef: null,
            portion: 1,
            nutrientsPerServing: { energyKcal: null },
          },
        ]);
      } finally {
        run.close();
      }
    },
  );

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
