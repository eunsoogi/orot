import { manualMenuItem } from '../mealEdits';
import {
  calculateMealFoodAmount,
  measuredMealFoodPresets,
} from '../mealFoodPortion';

test('measured quick choices always stay within the matching food basis and save limits', () => {
  const small = {
    ...manualMenuItem('합성 식품'),
    servingAmount: 4,
    servingUnit: 'g' as const,
  };
  const milk = { ...small, servingAmount: 299, servingUnit: 'ml' as const };
  expect(
    calculateMealFoodAmount(small, { text: '100', unit: 'g' }, null),
  ).toBeNull();
  expect(measuredMealFoodPresets(small, 'ml', null)).toEqual([]);
  expect(measuredMealFoodPresets(small, 'g', null)).toEqual([2, 4, 6, 8]);
  expect(measuredMealFoodPresets(small, 'g', 2)).toEqual([4, 8, 12, 16]);
  expect(measuredMealFoodPresets(milk, 'ml', 2)).toEqual([100, 200, 300, 400]);
  expect(calculateMealFoodAmount(small, { text: '16', unit: 'g' }, 2)).toEqual({
    portion: 2,
    sharePeople: 2,
    shareTotal: 4,
  });
});
