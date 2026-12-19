import '../testSupport/mockMealPhotoNative';
import { keywordNutritionScorer } from '../../nutritionReference/manualNutritionSimilarityScoring';
import {
  printedMeal,
  searchPrintedFixtureFoods,
} from '../testSupport/printedMealCatalogFixture';

const original = '포테토칩 오리지널';
const typo = '포테도치';
const exactPackage = '농심 포테토칩 오리지널 60g';
const competingSize = '농심 포테토칩 오리지널 125g';
const differentFlavor = '농심 포테토칩 스위트콘맛 125g';
const larger = ['large-first', original, 1, 49000, 2, '125g', '30g'] as const;
const compatible = [
  'official-smaller-potato',
  original,
  1,
  53000,
  2,
  '60g',
  '30g',
] as const;

describe.each(['manual', 'registration'] as const)(
  '%s printed snack spelling',
  trigger => {
    test.each([
      {
        scene:
          'a complete label corrects the typo without reordering the All tie',
        evidence: [exactPackage],
      },
      {
        scene: 'non-measured same title preserves true All tie order',
        evidence: ['농심 포테토칩 오리지널'],
      },
      {
        scene: 'competing same-family weights preserve true All tie order',
        evidence: [exactPackage, competingSize],
      },
      {
        scene:
          'a distinct flavor cannot transfer its weight to the original-family match',
        evidence: [differentFlavor],
      },
    ])('$scene', async ({ evidence }) => {
      const fixture = await printedMeal(trigger, {
        reply: typo,
        extraProducts: [larger, compatible],
        labels: async () => evidence,
      });
      try {
        const offered = (
          await searchPrintedFixtureFoods(fixture, original)
        ).flatMap(row => (row.kind === 'public' ? [row.food] : []));
        const first = offered[0]!;
        const smaller = offered.find(row => row.code === compatible[0])!;
        expect(first.code).toBe(larger[0]);
        expect(smaller.code).toBe(compatible[0]);
        const rank = keywordNutritionScorer(original, offered);
        expect(rank(first).score).toBeGreaterThan(0);
        expect(rank(first).score).toBe(rank(smaller).score);
        await fixture.run();
        const item = (await fixture.saved())?.meal.menuItems[0];
        expect(item).toMatchObject({
          name: original,
          portion: 1,
          servingAmount: 30,
          servingUnit: 'g',
          nutrientsPerServing: {
            energyKcal: 147,
          },
          foodRef: { kind: 'official_db', code: first.code },
        });
        expect(item?.enteredQuantity).toBeUndefined();
      } finally {
        fixture.close();
      }
    });

    test.each(['incomplete', 'foreign', 'multiple'] as const)(
      'does not borrow an unauthorized complete measured package: %s',
      async coverage => {
        const fixture = await printedMeal(trigger, {
          reply: typo,
          extraProducts: [larger, compatible],
          photos: coverage === 'multiple' ? 2 : 1,
          groups: async ids => [
            {
              photoId: coverage === 'foreign' ? 'different-photo' : ids[0]!,
              complete: coverage !== 'incomplete',
              lines: [exactPackage],
            },
            ...(coverage === 'multiple'
              ? [
                  {
                    photoId: ids[1]!,
                    complete: true,
                    lines: [],
                  },
                ]
              : []),
          ],
        });
        try {
          await fixture.run();
          expect((await fixture.saved())?.meal.menuItems[0]).toMatchObject({
            name: original,
            foodRef: { kind: 'official_db', code: larger[0] },
            nutrientsPerServing: { energyKcal: 147 },
            servingAmount: 30,
            servingUnit: 'g',
            portion: 1,
          });
        } finally {
          fixture.close();
        }
      },
    );

    test('a three-item meal uses its independent All results without reusing snack weight', async () => {
      const fixture = await printedMeal(trigger, {
        reply: [typo, '새우깡', '콘스낵'].join('\n'),
        extraProducts: [compatible],
        labels: async () => [exactPackage, '농심 새우깡'],
      });
      try {
        await fixture.run();
        expect((await fixture.saved())?.meal.menuItems).toMatchObject([
          {
            name: original,
            foodRef: { code: compatible[0] },
            portion: 1,
            nutrientsPerServing: { energyKcal: 159 },
          },
          { name: '새우깡', foodRef: { code: 'shrimp' } },
          {
            name: '콘스낵',
            foodRef: { kind: 'official_db', code: 'corn-branded' },
            nutrientsPerServing: { energyKcal: 141 },
          },
        ]);
        expect(
          (await fixture.saved())?.meal.menuItems[0]?.enteredQuantity,
        ).toBeUndefined();
      } finally {
        fixture.close();
      }
    });

    test('does not assign one measured package to another detection of the same family', async () => {
      const fixture = await printedMeal(trigger, {
        reply: [typo, original, '새우깡'].join('\n'),
        extraProducts: [compatible],
        labels: async () => [exactPackage, '농심 새우깡'],
      });
      try {
        await fixture.run();
        const items = (await fixture.saved())?.meal.menuItems ?? [];
        expect(
          items.filter(
            item =>
              item.foodRef?.kind === 'official_db' &&
              item.foodRef.code === compatible[0],
          ),
        ).toHaveLength(1);
        // The recognized typo and its exact canonical spelling remain one
        // meal item, without changing the separate shrimp snack identity.
        expect(items.map(({ name }) => name)).toEqual([original, '새우깡']);
        expect(items.every(item => item.enteredQuantity === undefined)).toBe(
          true,
        );
      } finally {
        fixture.close();
      }
    });

    test('a measured line with no matching official package does not suppress a unique ordinary match', async () => {
      const fixture = await printedMeal(trigger, {
        reply: [typo, '새우깡', '콘스낵'].join('\n'),
        labels: async () => ['농심 포테토칩 오리지널 1g', '농심 새우깡'],
      });
      try {
        await fixture.run();
        const item = (await fixture.saved())?.meal.menuItems[0];
        expect(item).toMatchObject({
          name: original,
          foodRef: { code: 'potato-original' },
          nutrientsPerServing: { energyKcal: 150 },
        });
        expect(item?.enteredQuantity).toBeUndefined();
      } finally {
        fixture.close();
      }
    });

    test.each([
      [50000, 'aaa-identical-125g'],
      [53000, 'aaa-identical-125g'],
    ] as const)(
      'same measured package ties preserve whichever complete source row All returns first (%s)',
      async (energy, code) => {
        const fixture = await printedMeal(trigger, {
          reply: typo,
          extraProducts: [
            ['aaa-identical-125g', original, 1, energy, 2, '125g', '30g'],
          ],
          labels: async () => [competingSize],
        });
        try {
          await fixture.run();
          const item = (await fixture.saved())?.meal.menuItems[0];
          expect(item).toMatchObject({
            foodRef: { kind: 'official_db', code },
            nutrientsPerServing: { energyKcal: energy === 50000 ? 150 : 159 },
          });
          expect(item?.enteredQuantity).toBeUndefined();
        } finally {
          fixture.close();
        }
      },
    );
  },
);
