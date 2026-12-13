import {
  emptyMealNutrients,
  mealNutritionTotals,
  type MealMenuItem,
} from '@orot/domain';
import { render, screen, within } from '@testing-library/react-native';
import { View } from 'react-native';
import { DietMacroTotals } from '../DietMacroTotals';
import { DietNutritionSummary } from '../DietNutritionSummary';

const item: MealMenuItem = {
  name: '합성 메뉴',
  nameSource: 'manual',
  nutritionSource: 'ai_estimated',
  foodRef: null,
  servingLabel: '1회',
  servingAmount: null,
  servingUnit: null,
  nutrientsPerServing: {
    ...emptyMealNutrients(),
    carbohydrateG: 12,
    proteinG: 0,
    sugarsG: 2,
    energyKcal: 0,
    sodiumMg: 125,
  },
  portion: 1.5,
  shareTotal: null,
  sharePeople: null,
};

const summaryValues = {
  carbohydrateG: '18 g',
  proteinG: '0 g',
  fatG: '- g',
  sugarsG: '3 g',
} as const;

test.each([320, 820])(
  'guide a saved meal and Today through identical nutrient cells at %ipt',
  async width => {
    const totals = mealNutritionTotals([item]);
    await render(
      <View style={{ width }}>
        <DietMacroTotals totals={totals} testIDPrefix="overview-meal" />
        <DietNutritionSummary scope="meal" totals={totals} />
      </View>,
    );
    for (const [key, amount] of Object.entries(summaryValues)) {
      const overview = screen.getByTestId(`overview-meal-${key}`);
      const saved = screen.getByTestId(`diet-meal-total-macro-${key}`);
      expect(saved.props.style).toEqual(overview.props.style);
      expect(within(overview).getByText(amount)).toBeVisible();
      expect(within(saved).getByText(amount)).toBeVisible();
    }
    const meal = within(screen.getByTestId('diet-nutrition-meal'));
    expect(meal.getByLabelText('영양 정보 없음')).toHaveTextContent('- g');
    expect(meal.getByText(/0 kcal/u)).toBeVisible();
    expect(meal.getByText(/188 mg/u)).toBeVisible();
    expect(
      within(screen.getByTestId('overview-meal-carbohydrateG')).getByText(
        '추정 포함',
      ),
    ).toBeVisible();
  },
);

test('an empty saved meal has no false total; the widget keeps its empty metric shape', async () => {
  await render(
    <>
      <DietMacroTotals totals={null} testIDPrefix="overview-meal" />
      <DietNutritionSummary scope="meal" totals={null} />
    </>,
  );
  expect(screen.queryByTestId('diet-nutrition-meal')).toBeNull();
  expect(screen.getAllByText('- g')).toHaveLength(4);
});
