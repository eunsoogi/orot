import {
  CustomFoodSchema,
  customFoodServingKey,
  dayNutritionTotals,
  displayNutrientValue,
  eatenNutrientValue,
  effectiveMealPortion,
  emptyMealNutrients,
  MealEntrySchema,
  MealMenuItemSchema,
  mealNutritionTotals,
  normalizeFoodName,
  type MealMenuItem,
  type MealNutrientValues,
} from '../src';

// Synthetic food values, not taken from any real database row.
const nutrients = (values: Partial<MealNutrientValues>): MealNutrientValues => ({
  ...emptyMealNutrients(),
  ...values,
});

const item = (overrides: Partial<MealMenuItem> = {}): MealMenuItem => ({
  name: '김치찌개',
  nameSource: 'manual',
  nutritionSource: 'user_custom',
  foodRef: null,
  servingLabel: '1인분',
  servingAmount: null,
  servingUnit: null,
  nutrientsPerServing: nutrients({ energyKcal: 300, sodiumMg: 1200 }),
  portion: 1,
  shareTotal: null,
  sharePeople: null,
  ...overrides,
});

describe('meal nutrition totals', () => {
  it('sums known values only and reports how many foods each total uses', () => {
    const totals = mealNutritionTotals([
      item(),
      item({ name: '계란말이', nutrientsPerServing: nutrients({ energyKcal: 150 }) }),
      item({ name: '반찬', nutritionSource: null, nutrientsPerServing: emptyMealNutrients() }),
    ])!;
    expect(totals.energyKcal).toEqual({
      value: 450,
      counted: 2,
      foods: 3,
      includesAiEstimate: false,
    });
    expect(totals.sodiumMg).toMatchObject({ value: 1200, counted: 1, foods: 3 });
  });

  it('keeps an all-unknown nutrient null instead of zero', () => {
    const totals = mealNutritionTotals([
      item({ nutritionSource: null, nutrientsPerServing: emptyMealNutrients() }),
    ])!;
    expect(totals.energyKcal.value).toBeNull();
    expect(totals.energyKcal.counted).toBe(0);
  });

  it('keeps a recorded zero as zero', () => {
    const totals = mealNutritionTotals([item({ nutrientsPerServing: nutrients({ sugarsG: 0 }) })])!;
    expect(totals.sugarsG).toMatchObject({ value: 0, counted: 1 });
  });

  it('returns no totals for a photo-only meal', () => {
    expect(mealNutritionTotals([])).toBeNull();
    expect(dayNutritionTotals([{ menuItems: [] }])).toBeNull();
  });

  it('multiplies by the eaten portion and flags AI estimates', () => {
    const totals = dayNutritionTotals([
      {
        menuItems: [item({ portion: 0.33, nutrientsPerServing: nutrients({ energyKcal: 1800 }) })],
      },
      {
        menuItems: [
          item({
            nutritionSource: 'ai_estimated',
            foodRef: { kind: 'custom_food', id: 'food-1' },
            nutrientsPerServing: nutrients({ energyKcal: 100.5 }),
          }),
        ],
      },
    ])!;
    expect(totals.energyKcal.value).toBe(694.5);
    expect(totals.energyKcal.includesAiEstimate).toBe(true);
    expect(totals.includesAiEstimate).toBe(true);
    expect(totals.sodiumMg.includesAiEstimate).toBe(false);
  });

  it('uses the exact shared amount of 299 mL for one food, meal, and day', () => {
    const shared = MealMenuItemSchema.parse(
      item({
        servingAmount: 500,
        servingUnit: 'ml',
        nutrientsPerServing: nutrients({ energyKcal: 500 }),
        portion: 0.3,
        shareTotal: 299 / 500,
        sharePeople: 2,
      }),
    );
    expect(shared.portion).toBe(0.3);
    expect(effectiveMealPortion(shared)).toBeCloseTo(299 / 500 / 2);
    expect(eatenNutrientValue(shared, 'energyKcal')).toBeCloseTo(149.5);
    expect(mealNutritionTotals([shared])?.energyKcal.value).toBe(149.5);
    expect(dayNutritionTotals([{ menuItems: [shared] }])?.energyKcal.value).toBe(149.5);

    expect(effectiveMealPortion({ ...shared, sharePeople: null })).toBe(0.3);
    expect(effectiveMealPortion({ ...shared, shareTotal: null })).toBe(0.3);
    expect(effectiveMealPortion({ ...shared, sharePeople: 1 })).toBe(0.3);
    expect(effectiveMealPortion({ ...shared, sharePeople: 1.5 })).toBe(0.3);
    expect(effectiveMealPortion({ ...shared, shareTotal: Infinity })).toBe(0.3);
    expect(effectiveMealPortion({ ...shared, shareTotal: 101 })).toBe(0.3);
    expect(effectiveMealPortion({ ...shared, portion: 0.4 })).toBe(0.4);
  });

  it('keeps sugars separate and includes unlogged meals in day coverage', () => {
    const totals = dayNutritionTotals([
      {
        menuItems: [
          item({
            portion: 1.5,
            nutrientsPerServing: nutrients({
              carbohydrateG: 12,
              sugarsG: 2,
              proteinG: 0,
            }),
          }),
          item({ nutritionSource: null, nutrientsPerServing: emptyMealNutrients() }),
        ],
      },
      { menuItems: [] },
    ])!;
    expect(totals.mealsWithoutMenu).toBe(1);
    expect(totals.carbohydrateG).toMatchObject({ value: 18, counted: 1, foods: 2 });
    expect(totals.sugarsG).toMatchObject({ value: 3, counted: 1, foods: 2 });
    expect(totals.proteinG).toMatchObject({ value: 0, counted: 1 });
    expect(totals.fatG.value).toBeNull();
  });

  it('rounds for display only', () => {
    expect(displayNutrientValue('energyKcal', 694.5)).toBe(695);
    expect(displayNutrientValue('proteinG', 9.94)).toBe(9.9);
    expect(displayNutrientValue('proteinG', 10.4)).toBe(10);
    expect(displayNutrientValue('sodiumMg', 1200.6)).toBe(1201);
  });
});

describe('meal record contracts', () => {
  it('rejects a name-only food that carries nutrient values', () => {
    expect(MealMenuItemSchema.safeParse(item({ nutritionSource: null })).success).toBe(false);
  });

  it('requires public data values to keep their food code and data version', () => {
    expect(MealMenuItemSchema.safeParse(item({ nutritionSource: 'official_db' })).success).toBe(
      false,
    );
    expect(
      MealMenuItemSchema.safeParse(
        item({
          nutritionSource: 'official_db',
          foodRef: { kind: 'official_db', code: 'D000001', dataVersion: 'kr-food-2026-12-01' },
        }),
      ).success,
    ).toBe(true);
  });

  it.each([
    ['portion below 0.1', { portion: 0.05 }],
    ['portion above 20', { portion: 21 }],
    ['energy above 5000 kcal', { nutrientsPerServing: nutrients({ energyKcal: 5001 }) }],
    ['negative grams', { nutrientsPerServing: nutrients({ fatG: -1 }) }],
    ['more than two decimals', { nutrientsPerServing: nutrients({ fatG: 1.234 }) }],
  ])('rejects %s', (_label, overrides) => {
    expect(MealMenuItemSchema.safeParse(item(overrides as Partial<MealMenuItem>)).success).toBe(
      false,
    );
  });

  it.each([0, 21, 1.5, -1])('rejects party size %s', (partySize) => {
    expect(
      MealEntrySchema.safeParse({
        id: 'meal-1',
        occurredAt: '2026-12-07T03:34:10.000Z',
        utcOffsetMinutes: 540,
        timeSource: 'exif',
        detectedAt: null,
        slot: 'lunch',
        slotSource: 'auto',
        menuItems: [],
        partySize,
        createdAt: '2026-12-07T03:34:10.000Z',
        updatedAt: '2026-12-07T03:34:10.000Z',
      }).success,
    ).toBe(false);
  });

  it('records the AI recipient and model only for AI estimates', () => {
    const food = {
      id: 'food-1',
      name: '닭가슴살 샐러드',
      servingLabel: '1인분',
      servingAmount: null,
      servingUnit: null,
      nutrients: nutrients({ energyKcal: 250 }),
      source: 'ai_estimated' as const,
      estimatedBy: null,
      createdAt: '2026-12-07T03:34:10.000Z',
      updatedAt: '2026-12-07T03:34:10.000Z',
      lastUsedAt: null,
    };
    expect(CustomFoodSchema.safeParse(food).success).toBe(false);
    expect(
      CustomFoodSchema.safeParse({
        ...food,
        estimatedBy: { recipient: 'OpenAI', model: 'synthetic-model' },
      }).success,
    ).toBe(true);
  });

  it('compares food names without spaces, width or bracketed notes', () => {
    expect(normalizeFoodName('돼지고기 김치찌개(국)')).toBe(normalizeFoodName('돼지고기김치찌개'));
    expect(normalizeFoodName('ＡＢＣ 라면')).toBe('abc라면');
    expect(
      customFoodServingKey({ servingLabel: '1 인분', servingAmount: null, servingUnit: null }),
    ).toBe(customFoodServingKey({ servingLabel: '1인분', servingAmount: null, servingUnit: null }));
  });
});
