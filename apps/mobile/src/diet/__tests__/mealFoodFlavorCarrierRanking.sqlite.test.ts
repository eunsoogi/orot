import '../testSupport/mockMealPhotoNative';
import { manualMenuItem } from '../mealEdits';
import { searchMealFoods } from '../mealFoodSearch';
import { printedMeal } from '../testSupport/printedMealCatalogFixture';

const chip = '포테도치 감자칩';
const jelly = chip + '맛 젤리';
const sauce = chip + '맛 소스';
const drink = chip + '맛 음료';
const rare = '별무루깃솔칩';
const wrapped = jelly + ' (플레인)';
const plus = chip + '맛 A+C 젤리';
const minus = chip + '맛 A-C 젤리';

const carriers = [
  ['flavored-jelly', jelly, 4, 32000, 2, '200g', '30g'],
  ['flavored-sauce', sauce, 4, 33000, 2, '200g', '30g'],
  ['flavored-drink', drink, 4, 34000, 2, '200g', '30g'],
] as const;
const lone = [
  ['only-held', rare + '맛 젤리', 4, 31100, 2, '200g', '30g'],
] as const;
const jellyRival = [
  ['another-jelly', jelly, 3, 35500, 2, '200g', '30g'],
] as const;
const wrappedCarrier = [
  ['wrapped-jelly', wrapped, 4, 32000, 2, '200g', '30g'],
] as const;
const markedCarriers = [
  ['plus-jelly', plus, 4, 32000, 2, '200g', '30g'],
  ['minus-jelly', minus, 4, 31000, 2, '200g', '30g'],
] as const;

const amounts = {
  ...manualMenuItem('유지할 합성 차'),
  enteredQuantity: { value: 76, unit: 'ml' as const },
  servingLabel: '100 mL',
  servingAmount: 100,
  servingUnit: 'ml' as const,
  portion: 0.76,
};

describe.each(['registration', 'manual'] as const)(
  'common %s ranking distinguishes a food from its described flavor',
  trigger => {
    test.each([
      {
        title: 'bare chip keeps all returned typed carriers below the chip',
        query: chip,
        offered: carriers,
        code: 'potato-pasta',
        kcal: 169.5,
        visible: carriers.map(row => row[0]),
        only: false,
      },
      {
        title: 'an explicitly requested jelly is a real exact winner',
        query: jelly,
        offered: carriers,
        code: 'flavored-jelly',
        kcal: 96,
        visible: ['flavored-drink'],
        only: false,
      },
      {
        title: 'an explicitly requested sauce is a real exact winner',
        query: sauce,
        offered: carriers,
        code: 'flavored-sauce',
        kcal: 99,
        visible: [],
        only: false,
      },
      {
        title: 'an explicitly requested drink is a real exact winner',
        query: drink,
        offered: carriers,
        code: 'flavored-drink',
        kcal: 102,
        visible: ['flavored-jelly'],
        only: false,
      },
      {
        title: 'a genuinely lone returned weak reference is still used',
        query: rare,
        offered: lone,
        code: 'only-held',
        kcal: 93.3,
        visible: [],
        only: true,
      },
      {
        title: 'equal explicit carrier source follows physical order',
        query: jelly,
        offered: [...carriers, ...jellyRival],
        code: 'flavored-jelly',
        kcal: 96,
        visible: ['another-jelly'],
        only: false,
      },
      {
        title: 'reversing genuinely equal carrier sources reverses the tie',
        query: jelly,
        offered: [...jellyRival, ...carriers],
        code: 'another-jelly',
        kcal: 106.5,
        visible: ['flavored-jelly'],
        only: false,
      },
      {
        title: 'qualifier wrapped after a carrier is not a primary chip',
        query: chip,
        offered: wrappedCarrier,
        code: 'potato-pasta',
        kcal: 169.5,
        visible: ['wrapped-jelly'],
        only: false,
      },
      {
        title: 'both meaningful marked carriers remain available below a chip',
        query: chip,
        offered: markedCarriers,
        code: 'potato-pasta',
        kcal: 169.5,
        visible: ['plus-jelly', 'minus-jelly'],
        only: false,
      },
      {
        title: 'explicit wrapped jelly still uses its original source',
        query: wrapped,
        offered: wrappedCarrier,
        code: 'wrapped-jelly',
        kcal: 96,
        visible: [],
        only: false,
      },
      {
        title: 'explicit plus remains the exact offered product',
        query: plus,
        offered: markedCarriers,
        code: 'plus-jelly',
        kcal: 96,
        visible: ['minus-jelly'],
        only: false,
      },
      {
        title: 'explicit minus remains the exact offered product',
        query: minus,
        offered: markedCarriers,
        code: 'minus-jelly',
        kcal: 93,
        visible: ['plus-jelly'],
        only: false,
      },
    ])('$title', async ({ query, offered, code, kcal, visible, only }) => {
      const fixture = await printedMeal(trigger, {
        reply: query,
        labels: async () => [],
        menu: [amounts],
        extraProducts: offered,
      });
      try {
        const all = await searchMealFoods(
          {
            listCustomFoods: async () => [],
            openReference: fixture.openReference,
          },
          query,
          'all',
        );
        const codes = all.flatMap(row =>
          row.kind === 'public' ? [row.food.code] : [],
        );
        await fixture.run();
        const items = (await fixture.saved())!.meal.menuItems;
        expect(items).toHaveLength(2);
        expect(items[0]).toEqual(amounts);
        expect({ searched: codes[0], saved: items[1]!.foodRef }).toMatchObject({
          searched: code,
          saved: { kind: 'official_db', code },
        });
        if (only) expect(codes).toEqual([code]);
        expect(codes).toEqual(expect.arrayContaining(visible));
        expect(items[1]).toMatchObject({
          name: query,
          foodRef: {
            kind: 'official_db',
            code,
            dataVersion: 'kr-food-2099-01-01',
          },
          portion: 1,
          servingAmount: 30,
          servingUnit: 'g',
          nutrientsPerServing: { energyKcal: kcal },
        });
        expect(items[1]).not.toHaveProperty('enteredQuantity');
        expect(fixture.photo.requests).toHaveLength(1);
        expect(JSON.stringify(fixture.photo.requests)).not.toContain(
          amounts.name,
        );
      } finally {
        fixture.close();
      }
    });
  },
);
