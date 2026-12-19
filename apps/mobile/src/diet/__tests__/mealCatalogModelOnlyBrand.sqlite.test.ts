import { mealFoodPortionLabel } from '../mealFoodDisplay';
import { printedMeal } from '../testSupport/printedMealCatalogFixture';

const name = '검증두부';
const weak = ['loud-maker-weaker', '푸른샘 저온 검증두부', 5, 12000] as const;
const best = ['compatible-maker-best', name, 6, 7200] as const;
const alternate = ['independent-maker', '다른회사 검증두부', 4, 8600] as const;
const tagged = (brand: string) => name + ' [상표=' + brand + ']';
const branded = '푸른샘 검증두부';
const verified = ['verified-brand', branded, 5, 9500] as const;

describe.each(['registration', 'manual'] as const)(
  '%s: model-only brand qualification',
  trigger => {
    test.each(['가짜상표', '푸른샘'] as const)(
      'uses the strongest compatible real row across makers when local print does not substantiate %s',
      async brand => {
        const fixture = await printedMeal(trigger, {
          reply: tagged(brand),
          extraProducts: [weak, alternate, best],
          labels: async () => ['보관 안내', name],
        });
        try {
          await fixture.run();
          const items = (await fixture.saved())!.meal.menuItems;
          expect(items).toMatchObject([
            {
              name,
              foodRef: { kind: 'official_db', code: best[0] },
              portion: 1,
              nutrientsPerServing: { energyKcal: 21.6 },
            },
          ]);
          expect(mealFoodPortionLabel(items[0]!)).toBe('1인분');
          expect(fixture.packageLabelGroups).toHaveBeenCalledTimes(1);
          expect(fixture.example).not.toHaveBeenCalled();
          expect(fixture.photo.requests).toHaveLength(1);
          expect(JSON.stringify(fixture.photo.requests)).not.toContain(brand);
        } finally {
          fixture.close();
        }
      },
    );

    test('a corroborated retail maker keeps its real row even if an unqualified exact title is present', async () => {
      const fixture = await printedMeal(trigger, {
        reply: tagged('푸른샘'),
        extraProducts: [best, verified, alternate],
        labels: async () => [branded],
      });
      try {
        await fixture.run();
        expect((await fixture.saved())!.meal.menuItems).toMatchObject([
          {
            name: branded,
            foodRef: { kind: 'official_db', code: verified[0] },
            nutrientsPerServing: { energyKcal: 28.5 },
          },
        ]);
      } finally {
        fixture.close();
      }
    });

    test.each([
      'printed rival',
      'incomplete inspection',
      'ambiguous model tags',
      'unknown catalog proof',
    ] as const)(
      'uses the visible All candidate without fabricating print authority (%s)',
      async mode => {
        const rival = '달빛뜰 검증두부';
        const props =
          mode === 'printed rival'
            ? { labels: async () => [branded, rival] }
            : mode === 'incomplete inspection'
              ? {
                  groups: async (ids: readonly string[]) => [
                    { photoId: ids[0]!, lines: [name], complete: false },
                  ],
                }
              : { labels: async () => [name] };
        const fixture = await printedMeal(trigger, {
          ...props,
          reply:
            mode === 'ambiguous model tags'
              ? tagged('푸른샘') + '\n' + tagged('달빛뜰')
              : tagged('푸른샘'),
          extraProducts: [best, verified, ['printed-rival', rival, 6, 14000]],
          failFirstReferenceOpen: mode === 'unknown catalog proof',
        });
        try {
          await fixture.run();
          const unavailable = mode === 'unknown catalog proof';
          expect((await fixture.saved())!.meal.menuItems).toMatchObject([
            {
              name,
              foodRef: unavailable
                ? null
                : { kind: 'official_db', code: best[0] },
              nutrientsPerServing: { energyKcal: unavailable ? null : 21.6 },
            },
          ]);
        } finally {
          fixture.close();
        }
      },
    );

    test('ignores a conflicting model tag when the explicit title leads the shared All result', async () => {
      const concreteTitle = '달빛뜰 검증두부';
      const fixture = await printedMeal(trigger, {
        reply: concreteTitle + ' [상표=가짜상표]',
        extraProducts: [best, ['literal-actual-maker', concreteTitle, 6, 9200]],
        labels: async () => ['보관 안내'],
      });
      try {
        await fixture.run();
        expect((await fixture.saved())!.meal.menuItems).toMatchObject([
          {
            name: concreteTitle,
            foodRef: { kind: 'official_db', code: 'literal-actual-maker' },
            nutrientsPerServing: { energyKcal: 27.6 },
          },
        ]);
      } finally {
        fixture.close();
      }
    });

    test('links the stronger bare-query result without rewriting the recognized label', async () => {
      const fixture = await printedMeal(trigger, {
        reply: tagged('푸른샘'),
        extraProducts: [weak, alternate],
        labels: async () => ['보관 안내'],
      });
      try {
        await fixture.run();
        expect((await fixture.saved())!.meal.menuItems).toMatchObject([
          {
            name,
            foodRef: { kind: 'official_db', code: alternate[0] },
            nutrientsPerServing: { energyKcal: 25.8 },
          },
        ]);
      } finally {
        fixture.close();
      }
    });

    test('keeps the clearly stronger exact unbranded reference beside distinct packaged weights', async () => {
      const fixture = await printedMeal(trigger, {
        reply: tagged('가짜상표'),
        extraProducts: [
          ['branded-shape-one', name, 3, 6000, 2, '100g', '30g'],
          ['branded-shape-two', name, 4, 14000, 2, '200g', '30g'],
          ['exact-unbranded', name, null, 7200, 2, '125g', '30g'],
        ],
        labels: async () => [name],
      });
      try {
        await fixture.run();
        expect((await fixture.saved())!.meal.menuItems).toMatchObject([
          {
            name,
            foodRef: { kind: 'official_db', code: 'exact-unbranded' },
            portion: 1,
            nutrientsPerServing: { energyKcal: 21.6 },
          },
        ]);
      } finally {
        fixture.close();
      }
    });

    test.each([
      ['equivalent rows', 100, 7200],
      ['different package weights', 200, 7200],
      ['different nutrition', 100, 15000],
    ] as const)(
      'uses the first tied All reference despite %s',
      async (_case, weight, kcal) => {
        const fixture = await printedMeal(trigger, {
          reply: tagged('가짜상표'),
          extraProducts: [
            ['same-measure-has-maker-one', name, 3, 7200, 2, '100g'],
            ['same-measure-has-maker-two', name, 4, kcal, 2, weight + 'g'],
          ],
          labels: async () => [name],
        });
        try {
          await fixture.run();
          const items = (await fixture.saved())!.meal.menuItems;
          expect(items).toMatchObject([
            {
              name,
              portion: 1,
              foodRef: {
                kind: 'official_db',
                code: 'same-measure-has-maker-one',
              },
              servingAmount: 30,
              servingUnit: 'g',
              nutrientsPerServing: { energyKcal: 21.6 },
            },
          ]);
          expect(mealFoodPortionLabel(items[0]!)).toBe('1인분');
        } finally {
          fixture.close();
        }
      },
    );

    test('can rank a maker-free title even if the complete print has only unrelated text', async () => {
      const fixture = await printedMeal(trigger, {
        reply: tagged('가짜상표'),
        extraProducts: [weak, alternate, best],
        labels: async () => ['보관 안내'],
      });
      try {
        await fixture.run();
        expect((await fixture.saved())!.meal.menuItems).toMatchObject([
          {
            name,
            foodRef: { kind: 'official_db', code: best[0] },
            nutrientsPerServing: { energyKcal: 21.6 },
          },
        ]);
      } finally {
        fixture.close();
      }
    });
  },
);
