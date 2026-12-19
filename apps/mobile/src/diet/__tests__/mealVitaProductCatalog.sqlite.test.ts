import '../testSupport/mockMealPhotoNative';
import { localPackagedFoodReference } from '../testSupport/localPackagedFoodReference';
import { manualMenuItem } from '../mealEdits';
import { printedMeal } from '../testSupport/printedMealCatalogFixture';

function product(
  code: string,
  title: string,
  maker: number,
  kcal: number,
  serving: string,
  category: number,
  basis: number,
  representative?: number,
) {
  return [
    code,
    title,
    maker,
    kcal,
    2,
    serving,
    serving,
    representative,
    category,
    null,
    basis,
  ] as const;
}
const catalog = [
  product('vita-ace-beverage', '비타500A.C.E', 17, 5000, '200mL', 15, 16),
  product('vita-ace-jelly', '비타500 ACE 젤리', 17, 30000, '10g', 18, 2),
  product('vita-zero-beverage', '비타500 ZERO', 17, 0, '200mL', 15, 16),
] as const;
const name = '비타500 A.C.E';
const scenarios = [
  ['model name only', []],
  ['exact OCR title', ['비타500A.C.E']],
  [
    'title plus maker and measure',
    ['비타500A.C.E', '광동제약주식회사', '200 mL'],
  ],
  ['title with measure', ['비타500A.C.E 200mL']],
] as const;

test('stock manual catalog shows the distinct products in the example index', async () => {
  const fixture = localPackagedFoodReference(undefined, catalog);
  try {
    const reference = await fixture.open();
    const manual = await reference.search('비타500');
    const matching = manual.filter(item => item.code.startsWith('vita-'));
    expect(matching.map(item => item.code).sort()).toEqual(
      catalog.map(row => row[0]).sort(),
    );
    const exact = await reference.search(name);
    expect(exact[0]).toMatchObject({
      code: 'vita-ace-beverage',
      manufacturer: '광동제약주식회사',
      servingReference: '200mL',
    });
  } finally {
    fixture.close();
  }
});

describe.each(['manual', 'registration'] as const)(
  '%s common recognition catalog',
  trigger => {
    test.each(scenarios)(
      'keeps exact ready beverage distinct from jelly and zero: %s',
      async (_lane, labels) => {
        const run = await printedMeal(trigger, {
          reply: name,
          labels: async () => labels,
          extraProducts: catalog,
        });
        try {
          await run.run();
          const item = (await run.saved())!.meal.menuItems.at(-1)!;
          expect(item).toMatchObject({
            foodRef: { code: 'vita-ace-beverage' },
            nutrientsPerServing: { energyKcal: 100 },
          });
        } finally {
          run.close();
        }
      },
    );

    test.each([
      ['same facts, separate eligible makers', 4, 5000, 'vita-ace-beverage'],
      ['different facts, separate makers', 4, 6500, null],
      ['different facts, same maker and package', 17, 6500, null],
    ] as const)('%s', async (_lane, manufacturer, kcal, expected) => {
      const extraProducts = [
        ...catalog,
        [
          'vita-shadow-drink',
          '비타500 A.C.E',
          manufacturer,
          kcal,
          2,
          '200mL',
          '200mL',
          undefined,
          15,
          null,
          16,
        ],
      ] as const;
      const run = await printedMeal(trigger, { reply: name, extraProducts });
      try {
        await run.run();
        const item = (await run.saved())!.meal.menuItems.at(-1)!;
        if (expected) {
          expect(item).toMatchObject({
            foodRef: { kind: 'official_db', code: expected },
            nutrientsPerServing: { energyKcal: 100 },
          });
        } else {
          expect(item.foodRef).toBeNull();
          expect(item.nutrientsPerServing?.energyKcal).toBeNull();
        }
      } finally {
        run.close();
      }
    });

    test('an eligible exact drink outranks related products from another maker', async () => {
      const extraProducts = [
        catalog[0],
        product('vita-rival-jelly', '비타500 ACE 젤리', 4, 30000, '10g', 18, 2),
        product('vita-rival-zero', '비타500 ZERO', 4, 0, '200mL', 15, 16),
        product(
          'vita-rival-approx',
          '비타500 ACE 음료',
          4,
          6000,
          '200mL',
          15,
          16,
        ),
      ] as const;
      const run = await printedMeal(trigger, { reply: name, extraProducts });
      try {
        await run.run();
        const item = (await run.saved())!.meal.menuItems.at(-1)!;
        expect(item).toMatchObject({
          foodRef: { kind: 'official_db', code: 'vita-ace-beverage' },
          nutrientsPerServing: { energyKcal: 100 },
        });
      } finally {
        run.close();
      }
    });

    test('keeps distinct physical package bases unresolved even if headline kcal agrees', async () => {
      const run = await printedMeal(trigger, {
        reply: name,
        extraProducts: [
          ...catalog,
          product(
            'vita-conflicting-package',
            '비타500 A.C.E',
            17,
            4000,
            '250mL',
            15,
            16,
          ),
        ],
      });
      try {
        await run.run();
        const item = (await run.saved())!.meal.menuItems.at(-1);
        expect(item?.foodRef).toBeNull();
        expect(item?.nutrientsPerServing.energyKcal).toBeNull();
      } finally {
        run.close();
      }
    });

    test('recovers the explicitly recognized ZERO drink with a real zero value', async () => {
      const run = await printedMeal(trigger, {
        reply: '비타500 ZERO',
        extraProducts: catalog,
      });
      try {
        await run.run();
        const item = (await run.saved())!.meal.menuItems.at(-1);
        expect(item?.foodRef).toHaveProperty('kind', 'official_db');
        expect(item?.foodRef).toHaveProperty('code', 'vita-zero-beverage');
        expect(item?.servingAmount).toBe(200);
        expect(item?.servingUnit).toBe('ml');
        expect(item?.nutrientsPerServing.energyKcal).toBe(0);
      } finally {
        run.close();
      }
    });
  },
);

test('a display fallback cannot make another equally scored retail title interchangeable', async () => {
  const run = await printedMeal('manual', {
    reply: '비타500 A.C.E (음료)',
    extraProducts: [
      product('zz-reference-ace', '비타500A.C.E', 17, 5000, '200mL', 15, 16),
      product(
        'aa-nearby-liquid',
        '비타500 A.C.E 음료',
        4,
        5000,
        '200mL',
        15,
        16,
      ),
      ...catalog.slice(1),
    ],
  });
  try {
    await run.run();
    expect((await run.saved())!.meal.menuItems.at(-1)?.foodRef).toBeNull();
  } finally {
    run.close();
  }
});

test.each([null, 31])(
  'does not overwrite an existing same-name item (%s kcal)',
  async energyKcal => {
    const existing = manualMenuItem(name);
    const old = {
      ...existing,
      nutritionSource: energyKcal === null ? null : ('user_custom' as const),
      enteredQuantity: { value: 61, unit: 'ml' as const },
      nutrientsPerServing: { ...existing.nutrientsPerServing, energyKcal },
    };
    const run = await printedMeal('manual', {
      reply: name,
      extraProducts: catalog,
      menu: [old],
    });
    try {
      await run.run();
      expect((await run.saved())!.meal.menuItems).toEqual([old]);
    } finally {
      run.close();
    }
  },
);
