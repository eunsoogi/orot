import { manualMenuItem } from '../mealEdits';
import { prepareManualNutritionSnapshot } from '../manualMealFoodNutritionSnapshot';

const item = {
  ...manualMenuItem('합성 분량'),
  servingAmount: 70,
  servingLabel: '70 g',
  servingUnit: 'g' as const,
  enteredQuantity: { value: 140, unit: 'g' as const },
  portion: 2,
};

test('manual nutrition does not infer a measure, a density, or a legacy repair', () => {
  const edited = { ...item, servingAmount: 140, servingLabel: '140 g' };
  const mismatch = { ...item, portion: 0.8, sharePeople: 2, shareTotal: 2 };
  expect(prepareManualNutritionSnapshot(mismatch, edited)).toBeNull();
  expect(prepareManualNutritionSnapshot(mismatch, mismatch)).toEqual(mismatch);
  const unshared = { ...item, portion: 0.8 };
  const renamedUnshared = {
    ...unshared,
    name: '이름만 바꾼 기록',
    nutrientsPerServing: { ...unshared.nutrientsPerServing, energyKcal: 32 },
  };
  expect(prepareManualNutritionSnapshot(unshared, edited, true)).toBeNull();
  expect(prepareManualNutritionSnapshot(unshared, renamedUnshared)).toEqual(
    expect.objectContaining({
      name: renamedUnshared.name,
      portion: unshared.portion,
      enteredQuantity: unshared.enteredQuantity,
      servingAmount: unshared.servingAmount,
      nutrientsPerServing: renamedUnshared.nutrientsPerServing,
    }),
  );
  expect(
    prepareManualNutritionSnapshot(
      { ...item, enteredQuantity: undefined },
      edited,
    ),
  ).toMatchObject({ portion: item.portion, enteredQuantity: undefined });
  const volume = {
    ...edited,
    servingUnit: 'ml' as const,
    servingLabel: '140 mL',
  };
  // Incoherent history may stay as it was, but cannot justify a new basis.
  expect(prepareManualNutritionSnapshot(mismatch, volume)).toBeNull();
  const historical = {
    ...mismatch,
    servingUnit: 'ml' as const,
    servingLabel: '70 mL',
  };
  const renamed = { ...historical, name: '그대로 둔 기록의 이름' };
  expect(prepareManualNutritionSnapshot(historical, renamed)).toEqual(renamed);
  expect(
    prepareManualNutritionSnapshot(historical, {
      ...historical,
      servingAmount: 100,
      servingLabel: '100 mL',
    }),
  ).toBeNull();
  expect(prepareManualNutritionSnapshot(item, volume)).toBeNull();
  expect(
    prepareManualNutritionSnapshot(item, {
      ...volume,
      servingAmount: item.servingAmount,
    }),
  ).toBeNull();
  expect(
    prepareManualNutritionSnapshot(item, {
      ...edited,
      servingUnit: null,
      servingAmount: null,
      servingLabel: '1인분',
    }),
  ).toBeNull();
  expect(prepareManualNutritionSnapshot(item, edited)).toMatchObject({
    portion: 1,
    enteredQuantity: item.enteredQuantity,
  });
});
