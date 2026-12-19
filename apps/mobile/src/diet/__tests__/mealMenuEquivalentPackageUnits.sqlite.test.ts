import '../testSupport/mockMealPhotoNative';
import { manualMenuItem } from '../mealEdits';
import { searchMealFoods } from '../mealFoodSearch';
import { printedMeal } from '../testSupport/printedMealCatalogFixture';

const title = '참유자 홍차음료';
const previous = {
  ...manualMenuItem('유지할 기존 식사'),
  enteredQuantity: { value: 76, unit: 'ml' as const },
  servingLabel: '100 mL',
  servingAmount: 100,
  servingUnit: 'ml' as const,
  portion: 0.76,
};

type PackageCase = {
  readonly label: string;
  readonly lines: readonly string[];
  readonly queryAmount?: string;
  readonly axis?: 'ml' | 'g';
  readonly second?: true;
  readonly reverse?: true;
  readonly incomplete?: true;
  readonly foreign?: true;
};
const receipt = (amount: string) => title + ' ' + amount;
const cases: readonly PackageCase[] = [
  {
    label: 'literal liters and catalog milliliters express the same capacity',
    lines: [receipt('0.2 L')],
    queryAmount: '0.2 L',
    second: true,
  },
  {
    label: 'a decimal comma does not pick a different physical package',
    lines: [receipt('0,2 L')],
    queryAmount: '0,2 L',
    second: true,
  },
  {
    label: 'two equivalent capacity labels are not competing packages',
    lines: [receipt('200 mL'), receipt('0.2 L')],
    queryAmount: '200 mL',
    second: true,
  },
  {
    label: 'reversing equivalent label order leaves package identity unchanged',
    lines: [receipt('0.2 L'), receipt('200 mL')],
    queryAmount: '0.2 L',
    second: true,
  },
  {
    label: 'an equivalent metric mass does not require a density conversion',
    lines: [receipt('200 g'), receipt('0.2 kg')],
    queryAmount: '0.2 kg',
    axis: 'g',
    second: true,
  },
  {
    label: 'different capacities still use the actual stable tie order',
    lines: [receipt('200 mL'), receipt('0.1 L')],
    reverse: true,
  },
  {
    label: 'volume never supplies a mass package match',
    lines: [receipt('200 mL')],
    axis: 'g',
  },
  {
    label: 'incomplete evidence never contributes measured authority',
    lines: [receipt('0.2 L')],
    incomplete: true,
  },
  {
    label: 'another photo cannot contribute measured authority',
    lines: [receipt('0.2 L')],
    foreign: true,
  },
  {
    label: 'different supplier titles never coalesce from equal capacities',
    lines: ['합성회사 ' + receipt('200 mL'), '다른회사 ' + receipt('0.2 L')],
  },
];

describe.each(['manual', 'registration'] as const)(
  '%s honors only equivalent current package measures on real rank ties',
  trigger => {
    test.each(cases)('$label', async scenario => {
      const unit = scenario.axis ?? 'ml';
      const basis = unit === 'ml' ? 16 : 2;
      const rows = [
        [
          'first-same-title',
          title,
          3,
          5000,
          2,
          '100' + unit,
          '30' + unit,
          undefined,
          undefined,
          null,
          basis,
        ],
        [
          'second-same-title',
          title,
          4,
          8000,
          2,
          '200' + unit,
          '30' + unit,
          undefined,
          undefined,
          0,
          basis,
        ],
      ] as const;
      const run = await printedMeal(trigger, {
        reply: title,
        menu: [previous],
        extraProducts: scenario.reverse ? [...rows].reverse() : rows,
        groups: async ids => [
          {
            photoId: scenario.foreign ? 'foreign-photo' : ids[0]!,
            complete: !scenario.incomplete,
            lines: scenario.lines,
          },
        ],
      });
      try {
        const typed = scenario.queryAmount
          ? receipt(scenario.queryAmount)
          : title;
        const results = await searchMealFoods(
          { listCustomFoods: async () => [], openReference: run.openReference },
          typed,
          'all',
        );
        const codes = results.flatMap(row =>
          row.kind === 'public' ? [row.food.code] : [],
        );
        await run.run();
        const items = (await run.saved())!.meal.menuItems;
        expect(items).toHaveLength(2);
        expect(items[0]).toEqual(previous);
        const saved = items[1]!;
        const usesSecond = Boolean(scenario.second || scenario.reverse);
        const expected = rows[usesSecond ? 1 : 0][0];
        expect({
          shown: codes[0],
          saved:
            saved.foodRef?.kind === 'official_db' ? saved.foodRef.code : null,
        }).toEqual({ shown: expected, saved: expected });
        expect(codes.sort()).toEqual(rows.map(row => row[0]).sort());
        expect(saved).toMatchObject({
          name: title,
          nutritionSource: 'official_db',
          portion: 1,
          servingAmount: 30,
          servingUnit: unit,
          nutrientsPerServing: usesSecond
            ? { energyKcal: 24, fiberG: 0 }
            : { energyKcal: 15, fiberG: null },
        });
        expect(saved.enteredQuantity).toBeUndefined();
        expect(run.photo.requests).toHaveLength(1);
        expect(JSON.stringify(run.photo.requests)).not.toContain(previous.name);
      } finally {
        run.close();
      }
    });
  },
);
