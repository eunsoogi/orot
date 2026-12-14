import {
  emptyMealNutrients,
  mealNutritionTotals,
  type MealMenuItem,
} from '@orot/domain';
import { render, screen, within } from '@testing-library/react-native';
import { StyleSheet, View } from 'react-native';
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
        <DietNutritionSummary scope="day" totals={totals} />
        <DietMacroTotals
          totals={totals}
          testIDPrefix="menu"
          showEnergy
          showSodium
        />
      </View>,
    );
    for (const [key, amount] of Object.entries(summaryValues)) {
      const overview = screen.getByTestId(`overview-meal-${key}`);
      const saved = screen.getByTestId(`diet-meal-total-macro-${key}`);
      const overviewValue = within(overview).getByText(amount);
      const savedValue = within(saved).getByText(amount);
      expect(savedValue.props.style).toEqual(overviewValue.props.style);
      expect(overviewValue).toBeVisible();
      expect(savedValue).toBeVisible();
    }
    const meal = within(screen.getByTestId('diet-nutrition-meal'));
    expect(meal.getByLabelText('영양 정보 없음')).toHaveTextContent('- g');
    const energy = meal.getByTestId('diet-meal-total-macro-energyKcal');
    const sodium = meal.getByTestId('diet-meal-total-macro-sodiumMg');
    expect(energy.parent).toBe(sodium.parent);
    expect(energy.parent).toBe(
      meal.getByTestId('diet-meal-total-macro-sugarsG').parent,
    );
    expect(within(energy).getByText('0 kcal')).toBeVisible();
    expect(within(sodium).getByText('188 mg')).toBeVisible();
    for (const prefix of [
      'diet-meal-total-macro',
      'diet-day-total-macro',
      'menu',
    ]) {
      const strip = screen.getByTestId(`${prefix}-strip`);
      expect(strip).toHaveProp('horizontal', true);
      expect(
        StyleSheet.flatten(strip.props.contentContainerStyle),
      ).toMatchObject({ flexWrap: 'nowrap' });
      expect(within(strip).getByText('0 kcal')).toBeVisible();
      expect(within(strip).getByText('188 mg')).toBeVisible();
    }
    expect(screen.queryByTestId('overview-meal-energyKcal')).toBeNull();
    expect(screen.queryByTestId('overview-meal-sodiumMg')).toBeNull();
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

test.each([
  ['energyKcal', 'sodiumMg'],
  ['sodiumMg', 'energyKcal'],
] as const)('adds %s without implicitly exposing %s', async (shown, hidden) => {
  await render(
    <DietMacroTotals
      totals={null}
      testIDPrefix="optional"
      showEnergy={shown === 'energyKcal'}
      showSodium={shown === 'sodiumMg'}
    />,
  );
  expect(screen.getByTestId(`optional-${shown}`)).toBeVisible();
  expect(screen.queryByTestId(`optional-${hidden}`)).toBeNull();
});
