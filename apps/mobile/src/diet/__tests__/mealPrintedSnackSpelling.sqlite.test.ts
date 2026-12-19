import '../testSupport/mockMealPhotoNative';
import { catalogSimilarity } from '../mealMenuCatalogSimilarity';
import { printedMeal } from '../testSupport/printedMealCatalogFixture';

const original = '포테토칩 오리지널';
const typo = '포테도치';
const exactPackage = '농심 포테토칩 오리지널 60g';
const competingSize = '농심 포테토칩 오리지널 125g';
const differentFlavor = '농심 포테토칩 스위트콘맛 125g';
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
        scene: 'one complete same package distinguishes actual source weights',
        evidence: [exactPackage],
        expected: compatible[0],
      },
      {
        scene:
          'non-measured same title cannot choose among different official facts',
        evidence: ['농심 포테토칩 오리지널'],
        expected: null,
      },
      {
        scene: 'competing same-family weights cannot choose a product',
        evidence: [exactPackage, competingSize],
        expected: null,
      },
      {
        scene:
          'actual distinct flavor does not satisfy the original-family request',
        evidence: [differentFlavor],
        expected: null,
      },
    ])('$scene', async ({ evidence, expected }) => {
      const fixture = await printedMeal(trigger, {
        reply: typo,
        extraProducts: [compatible],
        labels: async () => evidence,
      });
      try {
        await fixture.run();
        const item = (await fixture.saved())?.meal.menuItems[0];
        expect(item).toMatchObject({
          name: expected ? original : typo,
          portion: 1,
          nutrientsPerServing: { energyKcal: expected ? 159 : null },
          foodRef: expected ? { kind: 'official_db', code: expected } : null,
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
          extraProducts: [compatible],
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
            name: typo,
            foodRef: null,
            nutrientsPerServing: { energyKcal: null },
          });
        } finally {
          fixture.close();
        }
      },
    );

    test('a three-item meal assigns the current measured spelling only to the matching family', async () => {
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
          { name: '콘스낵', foodRef: null },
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
        expect(items.find(item => item.name === typo)).toMatchObject({
          foodRef: null,
        });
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
      [53000, null],
    ] as const)(
      'distinguishes interchangeable measured refs from conflicting nutrient facts (%s)',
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
            foodRef: code ? { code } : null,
            nutrientsPerServing: { energyKcal: code ? 150 : null },
          });
          expect(item?.enteredQuantity).toBeUndefined();
        } finally {
          fixture.close();
        }
      },
    );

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
