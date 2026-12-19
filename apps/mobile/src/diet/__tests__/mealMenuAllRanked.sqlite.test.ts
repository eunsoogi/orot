import { mealFoodPortionLabel } from '../mealFoodDisplay';
import { mealFoodSnapshot } from '../mealFoodSnapshot';
import { searchMealFoods } from '../mealFoodSearch';
import { manualMenuItem } from '../mealEdits';
import { printedMeal } from '../testSupport/printedMealCatalogFixture';

const product = '빙그레 바나나맛 우유';
const compact = '빙그레 바나나맛우유';
const milk = (
  code: string,
  maker: number,
  kcal: number | null,
  fiber: number | null,
) =>
  [
    code,
    product,
    maker,
    kcal,
    2,
    '240mL',
    '200mL',
    undefined,
    8,
    fiber,
    16,
  ] as const;

function allFoods(
  fixture: Awaited<ReturnType<typeof printedMeal>>,
  query: string,
) {
  return searchMealFoods(
    { listCustomFoods: async () => [], openReference: fixture.openReference },
    query,
    'all',
  );
}

describe.each(['manual', 'registration'] as const)(
  '%s shared All ranking',
  trigger => {
    test.each([product, compact])(
      'selects the first true All tie for %s without an OCR or nutrient veto',
      async reply => {
        const rows = [
          milk('registered-plant-a', 11, 41000, 0),
          milk('registered-plant-b', 13, 8700, 230),
          milk('registered-plant-c', 11, null, null),
        ] as const;
        const expectedCodes = rows.map(([code]) => code).sort();
        for (const extraProducts of [rows, [...rows].reverse()]) {
          const fixture = await printedMeal(trigger, {
            reply,
            labels: async () => ['별도 보관 안내'],
            extraProducts,
          });
          try {
            const reference = await fixture.openReference();
            const rawCodes = (await reference.search(reply))
              .filter(row => row.name === product)
              .map(row => row.code);
            expect(rawCodes.sort()).toEqual(expectedCodes);

            const offered = await allFoods(fixture, reply);
            const offeredCodes = offered
              .flatMap(row => (row.kind === 'public' ? [row.food.code] : []))
              .sort();
            expect(offeredCodes).toEqual(expectedCodes);
            const choice = offered[0];
            const first = extraProducts[0]!;
            expect(choice).toMatchObject({
              kind: 'public',
              food: { code: first[0] },
            });
            await fixture.run();
            const saved = (await fixture.saved())?.meal.menuItems;
            expect(saved).toEqual([
              { ...mealFoodSnapshot(choice!), nameSource: 'ai' },
            ]);
            expect(saved?.[0]).toMatchObject({
              portion: 1,
              servingAmount: 200,
              servingUnit: 'ml',
              nutritionSource: 'official_db',
              nutrientsPerServing: {
                energyKcal: first[3] === null ? null : first[3] / 50,
                fiberG: first[9] === null ? null : first[9] / 50,
              },
            });
            expect(saved?.[0]?.enteredQuantity).toBeUndefined();
            expect(mealFoodPortionLabel(saved![0]!)).toBe('1인분');
            expect(fixture.photo.requests).toHaveLength(1);
          } finally {
            fixture.close();
          }
        }
      },
    );

    test('an appended stronger similarity result can outrank the first keyword result', async () => {
      const reply = '토마토 새우 볶음밥';
      const fixture = await printedMeal(trigger, {
        reply,
        extraProducts: [
          ['weak-keyword', '매콤 토마토 새우 볶음밥 토핑', null, 6100, 1],
          ['strong-similar', '새우 토마토 볶음밥', null, 9500, 1],
        ],
      });
      try {
        const offered = await allFoods(fixture, reply);
        expect(offered.slice(0, 2).map(result => result.food)).toMatchObject([
          { code: 'weak-keyword' },
          { code: 'strong-similar' },
        ]);
        await fixture.run();
        expect((await fixture.saved())?.meal.menuItems).toMatchObject([
          {
            foodRef: { kind: 'official_db', code: 'strong-similar' },
            name: '새우 토마토 볶음밥',
          },
        ]);
      } finally {
        fixture.close();
      }
    });

    test('reanalysis uses the public serving basis without replacing the recorded amount or manual rows', async () => {
      const prior = {
        ...manualMenuItem(compact),
        nameSource: 'ai' as const,
        portion: 2,
        enteredQuantity: { unit: 'ml' as const, value: 76 },
      };
      const untouched = manualMenuItem('합성 수동 반찬');
      const fixture = await printedMeal(trigger, {
        reply: compact,
        menu: [untouched, prior],
        extraProducts: [milk('selected-blank-source', 11, null, null)],
      });
      try {
        await fixture.run();
        const saved = (await fixture.saved())?.meal.menuItems;
        expect(saved?.[0]).toEqual(untouched);
        expect(saved?.[1]).toMatchObject({
          name: prior.name,
          nameSource: prior.nameSource,
          portion: 0.38,
          enteredQuantity: prior.enteredQuantity,
          foodRef: { kind: 'official_db', code: 'selected-blank-source' },
          servingAmount: 200,
          servingUnit: 'ml',
          nutrientsPerServing: prior.nutrientsPerServing,
        });
        expect(mealFoodPortionLabel(saved![1]!)).toBe('76 mL');
        expect(saved).toHaveLength(2);
      } finally {
        fixture.close();
      }
    });

    test('a genuinely verified name correction is looked up rather than using the old detected dairy', async () => {
      const wrong = '서울우유요구르트';
      const fixture = await printedMeal(trigger, {
        reply: wrong,
        labels: async () => [product + ' 240 mL'],
        extraProducts: [
          ['unrelated-yogurt', wrong, 12, 13000],
          milk('actual-printed-product', 13, 8700, null),
        ],
      });
      try {
        await fixture.run();
        expect((await fixture.saved())?.meal.menuItems).toMatchObject([
          {
            name: product,
            foodRef: { kind: 'official_db', code: 'actual-printed-product' },
            portion: 1,
            servingAmount: 200,
          },
        ]);
      } finally {
        fixture.close();
      }
    });
  },
);

test.each([false, true])(
  'punctuation-only reanalysis links only one eligible saved row (ambiguous %s)',
  async ambiguous => {
    const canonical = '별빛 탄산250 A.C.E';
    const reply = '별빛탄산250ACE';
    const original = {
      ...manualMenuItem(canonical),
      nameSource: 'ai' as const,
      portion: 2,
    };
    const alternate = { ...original, name: reply };
    const fixture = await printedMeal('manual', {
      reply,
      extraProducts: [
        [
          'punctuated-catalog',
          canonical,
          3,
          8700,
          2,
          '240mL',
          '200mL',
          undefined,
          8,
          null,
          16,
        ],
      ],
      menu: ambiguous ? [original, alternate] : [original],
    });
    try {
      await fixture.run();
      const rows = (await fixture.saved())?.meal.menuItems;
      if (ambiguous) expect(rows).toEqual([original, alternate]);
      else
        expect(rows).toMatchObject([
          {
            name: canonical,
            nameSource: 'ai',
            portion: 2,
            foodRef: { kind: 'official_db', code: 'punctuated-catalog' },
          },
        ]);
    } finally {
      fixture.close();
    }
  },
);
