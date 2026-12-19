import '../testSupport/mockMealPhotoNative';
import { manualMenuItem } from '../mealEdits';
import { searchMealFoods } from '../mealFoodSearch';
import { canonicalRetailTypography } from '../mealMenuRetailIdentity';
import { printedMeal } from '../testSupport/printedMealCatalogFixture';

const base = '포테도치 감자칩';
const generic = '합성솔빛 과자';
const near = '달빛드림 스낵';
const absent = '적신산토리 바다별 유랑';
const absentFlavor = '무르꼬솔룩+향';
const tag = ' [상표=농심]';
const bracket = (product: string, flavor: string, maker = '') =>
  product + ' (' + flavor + ')' + maker;

const offered = [
  ['marked-bare', base, 1, 12000, 2, '200g', '30g'],
  ['marked-minus', base + ' 트러플-맛', 1, 16000, 2, '200g', '30g'],
  ['marked-plus', base + ' 트러플+맛', 1, 18000, 2, '200g', '30g'],
  ['unmarked', base + ' 트러플맛', 1, 21000, 2, '200g', '30g'],
  ['generic-plain', generic, 4, 14000, 2, '200g', '30g'],
  ['generic-plus', generic + ' 트러플+맛', 4, 18000, 2, '200g', '30g'],
  ['weak-unmarked', near + ' 트러플맛', 4, 15000, 2, '200g', '30g'],
] as const;
const originals = {
  ...manualMenuItem('유지할 합성 차'),
  enteredQuantity: { value: 76, unit: 'ml' as const },
  servingLabel: '100 mL',
  servingAmount: 100,
  servingUnit: 'ml' as const,
  portion: 0.76,
};

describe.each(['registration', 'manual'] as const)(
  'shared %s ranking preserves written marked flavor qualifiers',
  trigger => {
    test.each([
      {
        title: 'wrapped minus searches the same literal product as All',
        reply: bracket(base, '트러플-맛', tag),
        query: base + ' 트러플-맛',
        reference: 'marked-minus',
        expectedKcal: 48,
        lower: ['marked-plus', 'unmarked', 'marked-bare'],
      },
      {
        title: 'wrapped nonbreaking hyphen preserves the same meaningful sign',
        reply: bracket(base, '트러플‑맛', tag),
        query: base + ' 트러플‑맛',
        reference: 'marked-minus',
        expectedKcal: 48,
        lower: ['marked-plus', 'unmarked', 'marked-bare'],
      },
      {
        title: 'wrapped plus keeps its own product alongside the minus',
        reply: bracket(base, '트러플+맛', tag),
        query: base + ' 트러플+맛',
        reference: 'marked-plus',
        expectedKcal: 54,
        lower: ['marked-minus', 'unmarked', 'marked-bare'],
      },
      {
        title: 'brandless marked flavor uses the same complete qualifier',
        reply: bracket(generic, '트러플+맛'),
        query: generic + ' 트러플+맛',
        reference: 'generic-plus',
        expectedKcal: 54,
        lower: ['generic-plain'],
      },
      {
        title: 'opposed repeated marks do not manufacture one flavor',
        reply:
          bracket(base, '트러플-맛', tag) +
          '\n' +
          bracket(base, '트러플+맛', tag),
        query: base,
        reference: 'marked-bare',
        expectedKcal: 36,
        lower: ['marked-minus', 'marked-plus'],
      },
      {
        title: 'two opposed modifiers on one generic label remain ambiguous',
        reply: generic + ' (트러플-맛) (트러플+맛) [상표=다른회사]',
        query: generic,
        reference: 'generic-plain',
        expectedKcal: 42,
        lower: ['generic-plus'],
      },
      {
        title: 'numbers do not become either a flavor or entered quantity',
        reply: bracket(base, '30g', tag),
        query: base,
        reference: 'marked-bare',
        expectedKcal: 36,
        lower: [],
      },
      {
        title: 'a weaker unmarked reference does not erase the written sign',
        reply: bracket(near, '트러플+맛'),
        query: near + ' 트러플+맛',
        reference: 'weak-unmarked',
        expectedKcal: 45,
        lower: [],
      },
      {
        title:
          'an empty local catalog does not invent a match or lose the sign',
        reply: bracket(absent, absentFlavor),
        query: absent + ' ' + absentFlavor,
        reference: null,
        expectedKcal: null,
        lower: [],
      },
    ])('$title', async ({ reply, query, reference, expectedKcal, lower }) => {
      const fixture = await printedMeal(trigger, {
        reply,
        labels: async () => [],
        menu: [originals],
        extraProducts: offered,
      });
      try {
        const results = await searchMealFoods(
          {
            listCustomFoods: async () => [],
            openReference: fixture.openReference,
          },
          query,
          'all',
        );
        const codes = results.flatMap(row =>
          row.kind === 'public' ? [row.food.code] : [],
        );
        await fixture.run();
        const items = (await fixture.saved())!.meal.menuItems;
        expect(items).toHaveLength(2);
        expect(items[0]).toEqual(originals);
        const saved = items[1]!;
        const savedCode =
          saved.foodRef?.kind === 'official_db' ? saved.foodRef.code : null;
        expect({ searched: codes[0] ?? null, saved: savedCode }).toEqual({
          searched: reference,
          saved: reference,
        });
        expect(codes).toEqual(expect.arrayContaining(lower));
        expect(canonicalRetailTypography(saved.name)).toBe(
          canonicalRetailTypography(query),
        );
        expect(saved.portion).toBe(1);
        expect(saved).not.toHaveProperty('enteredQuantity');
        if (reference) {
          expect(saved).toMatchObject({
            foodRef: {
              kind: 'official_db',
              code: reference,
              dataVersion: 'kr-food-2099-01-01',
            },
            servingAmount: 30,
            servingUnit: 'g',
            nutrientsPerServing: { energyKcal: expectedKcal },
          });
        } else {
          expect(saved.foodRef ?? null).toBeNull();
        }
        expect(fixture.photo.requests).toHaveLength(1);
        expect(JSON.stringify(fixture.photo.requests)).not.toContain(
          originals.name,
        );
      } finally {
        fixture.close();
      }
    });
  },
);
