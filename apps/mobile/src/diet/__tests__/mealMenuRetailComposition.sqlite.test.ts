import '../testSupport/mockMealPhotoNative';
import { manualMenuItem } from '../mealEdits';
import { searchMealFoods } from '../mealFoodSearch';
import { printedMeal } from '../testSupport/printedMealCatalogFixture';

const base = '은빛 바삭칩';
const fr = '스텔라 로르티너';
const variants = [
  ['chip-bare', base, 3, 21000],
  ['chip-qual', base + ' 고추맛', 3, 50000],
  ['chip-other', base + ' 참깨향', 3, 40000],
  ['decimal', fr + ' X3.2', 3, 74000],
  ['decimal-opposite', fr + ' X3,2', 4, 65000],
  ['literal-x', fr + ' X', 4, 55000],
] as const;

const kept = {
  ...manualMenuItem('기존 합성 보리차'),
  enteredQuantity: { value: 76, unit: 'ml' as const },
  servingAmount: 100,
  servingUnit: 'ml' as const,
  servingLabel: '100 mL',
  portion: 0.76,
};

describe.each(['manual', 'registration'] as const)(
  '%s retains the literal retail product and not its count',
  trigger => {
    test.each([
      [
        base + ' (고추맛) x 3 [상표=합성회사]',
        base + ' (고추맛) x 3',
        'chip-qual',
        'chip-bare',
      ],
      [
        base + ' (고추맛) 125g x3 [상표=합성회사]',
        base + ' (고추맛) 125g x3',
        'chip-qual',
        'chip-bare',
      ],
      [
        base + ' (고추맛) × 3 [상표=합성회사]',
        base + ' (고추맛) × 3',
        'chip-qual',
        'chip-bare',
      ],
      [fr + ' X 3.2', fr + ' X 3.2', 'decimal', 'decimal-opposite'],
      [fr + ' X 3,2', fr + ' X 3,2', 'decimal-opposite', 'decimal'],
      [fr + ' X３．２', fr + ' X３．２', 'decimal', 'decimal-opposite'],
    ] as const)(
      '%s links the same returned product as All',
      async (reply, entry, code, weaker) => {
        const f = await printedMeal(trigger, {
          reply,
          menu: [kept],
          extraProducts: variants,
          labels: async () => [],
        });
        try {
          const all = await searchMealFoods(
            { listCustomFoods: async () => [], openReference: f.openReference },
            entry,
            'all',
          );
          const codes = all.flatMap(row =>
            row.kind === 'public' ? [row.food.code] : [],
          );
          expect(codes[0]).toBe(code);
          expect(codes).toContain(weaker);
          await f.run();
          const saved = (await f.saved())!.meal.menuItems;
          expect(saved[0]).toEqual(kept);
          expect(saved).toHaveLength(2);
          expect(saved[1]).toMatchObject({
            foodRef: {
              kind: 'official_db',
              code,
              dataVersion: 'kr-food-2099-01-01',
            },
            servingAmount: 30,
            servingUnit: 'g',
            portion: 1,
          });
          expect(saved[1]).not.toHaveProperty('enteredQuantity');
          expect(f.photo.requests).toHaveLength(1);
          expect(JSON.stringify(f.photo.requests)).not.toContain(kept.name);
        } finally {
          f.close();
        }
      },
    );
  },
);
