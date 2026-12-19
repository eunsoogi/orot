import '../testSupport/mockMealPhotoNative';
import { mealFoodProductScorer } from '../mealFoodProductSimilarity';
import { searchMealFoods } from '../mealFoodSearch';
import { withoutRetailPackageSyntax } from '../mealMenuRetailIdentity';
import { manualMenuItem } from '../mealEdits';
import { printedMeal } from '../testSupport/printedMealCatalogFixture';

const maker = '합성회사';
const title = '누리결칩 레몬향';
const typo = '누리결침';
const wrong = '누리결칩 라임향';
const official = ['literal-lemon', title, 3, 42000, 2, '60g', '30g'] as const;
const alternative = ['literal-lime', wrong, 3, 64000, 2, '40g', '30g'] as const;
const seen = maker + ' ' + title + ' 1g';
const remembered = {
  ...manualMenuItem(title),
  portion: 0.5,
  enteredQuantity: { value: 65, unit: 'g' as const },
};
type Fixture = Awaited<ReturnType<typeof printedMeal>>;
async function all(fixture: Fixture, query: string) {
  return (
    await searchMealFoods(
      {
        openReference: fixture.openReference,
        listCustomFoods: async () => [],
      },
      query,
      'all',
    )
  ).flatMap(result => (result.kind === 'public' ? [result.food.code] : []));
}

describe.each(['manual', 'registration'] as const)(
  '%s shared product qualifier and owned title',
  trigger => {
    test.each([
      'owned',
      'existing amount',
      'foreign',
      'incomplete',
      'two literal titles',
    ] as const)(
      '%s spelling evidence does not manufacture consumed weight or discard another source',
      async mode => {
        const fixture = await printedMeal(trigger, {
          reply: typo,
          extraProducts: [alternative, official],
          menu: mode === 'existing amount' ? [remembered] : [],
          groups: async ids => [
            {
              complete: mode !== 'incomplete',
              photoId: mode === 'foreign' ? 'unowned-synthetic' : ids[0]!,
              lines:
                mode === 'two literal titles'
                  ? [seen, maker + ' ' + wrong + ' 2g']
                  : [seen],
            },
          ],
        });
        try {
          const typed = await all(fixture, seen);
          expect(typed[0]).toBe(official[0]);
          expect(typed).toContain(alternative[0]);
          const ordinary = await all(fixture, typo);
          await fixture.run();
          const rows = (await fixture.saved())!.meal.menuItems;
          if (mode === 'existing amount') {
            expect(rows).toEqual([remembered]);
          } else if (mode === 'owned') {
            expect(rows).toMatchObject([
              {
                name: title,
                portion: 1,
                servingAmount: 30,
                servingUnit: 'g',
                foodRef: { code: official[0] },
              },
            ]);
            expect(rows[0]?.enteredQuantity).toBeUndefined();
          } else {
            expect(rows).toHaveLength(1);
            const item = rows[0]!;
            expect(
              item.foodRef?.kind === 'official_db' ? item.foodRef.code : null,
            ).toBe(ordinary[0] ?? null);
            expect(item.enteredQuantity).toBeUndefined();
          }
          expect(JSON.stringify(fixture.photo.requests)).not.toContain(seen);
          expect(JSON.stringify(fixture.photo.requests)).not.toContain(
            'literal-lemon',
          );
        } finally {
          fixture.close();
        }
      },
    );

    test('a complete exact title preempts a different near title on the same photo', async () => {
      const exact = maker + ' ' + typo + ' 125g';
      const fixture = await printedMeal(trigger, {
        reply: typo,
        extraProducts: [
          official,
          ['same-observed-title', typo, 3, 53000, 2, '250g', '30g'],
        ],
        labels: async () => [seen, exact],
      });
      try {
        expect((await all(fixture, typo))[0]).toBe('same-observed-title');
        expect((await all(fixture, seen))[0]).toBe(official[0]);
        await fixture.run();
        expect((await fixture.saved())?.meal.menuItems).toMatchObject([
          { name: typo, foodRef: { code: 'same-observed-title' } },
        ]);
      } finally {
        fixture.close();
      }
    });

    test('a nearby serial ending is not a spelling correction', async () => {
      const actual = '누리결칩 X313';
      const said = '누리결칩 X318';
      const fixture = await printedMeal(trigger, {
        reply: said,
        extraProducts: [
          ['serial-observed', actual, 3, 41000, 2, '200g', '30g'],
          ['serial-recognized', said, 3, 39000, 2, '300g', '30g'],
        ],
        labels: async () => [maker + ' ' + actual + ' 200g'],
      });
      try {
        const score = mealFoodProductScorer(said);
        const product = (name: string) => ({
          name,
          manufacturer: null,
          representativeName: null,
        });
        expect(score(product(said))).toBeGreaterThan(score(product(actual)));
        expect(withoutRetailPackageSyntax('누리결칩 X318', true)).toBe(said);
        expect(withoutRetailPackageSyntax('누리결칩 x318', true)).toBe(
          '누리결칩 x318',
        );
        for (const multipack of [' ×2', ' x 2', ' (x2)', ' 30g x2', ' 2개입'])
          expect(withoutRetailPackageSyntax('누리결칩' + multipack, true)).toBe(
            '누리결칩',
          );
        const expected = (await all(fixture, said))[0];
        expect(expected).toBe('serial-recognized');
        await fixture.run();
        expect((await fixture.saved())?.meal.menuItems).toMatchObject([
          {
            name: said,
            foodRef: { code: expected },
          },
        ]);
      } finally {
        fixture.close();
      }
    });

    test.each(['매운맛', '매운 맛'] as const)(
      'complete moved adjectival flavor matches without hiding a bare option: %s',
      async modifier => {
        const base = '솔빛찹쌀초롱';
        const plain = ['modifier-plain', base, 3, 44000] as const;
        const actual = ['modifier-hot', '매운' + base, 3, 49000] as const;
        const titleWithFlavor = base + ' ' + modifier;
        const fixture = await printedMeal(trigger, {
          reply: base + ' (' + modifier + ') [상표=' + maker + ']',
          extraProducts: [plain, actual],
          labels: async () => [],
        });
        try {
          const explicit = await all(fixture, titleWithFlavor);
          expect(explicit.slice(0, 2)).toEqual([actual[0], plain[0]]);
          expect(
            (await all(fixture, '솔빛 찹쌀초롱 ' + modifier)).slice(0, 2),
          ).toEqual([actual[0], plain[0]]);
          expect((await all(fixture, base))[0]).toBe(plain[0]);
          await fixture.run();
          expect((await fixture.saved())?.meal.menuItems).toMatchObject([
            {
              foodRef: { code: actual[0] },
            },
          ]);
        } finally {
          fixture.close();
        }
      },
    );
  },
);
