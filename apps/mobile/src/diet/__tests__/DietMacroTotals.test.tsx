import {
  emptyMealNutrients,
  mealNutritionTotals,
  type MealMenuItem,
} from '@orot/domain';
import { render, screen, within } from '@testing-library/react-native';
import { StyleSheet, View } from 'react-native';
import { OverviewMetricCard } from '../../routes/overview/OverviewMetricCard';
import { metricCardProjection } from '../../routes/overview/testSupport/overviewMetricCardFixture';
import { DietMacroTotals } from '../DietMacroTotals';
import { DietNutritionSummary } from '../DietNutritionSummary';
import { expectNutritionRows } from '../testSupport/nutritionRows';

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
  energyKcal: '0 kcal',
  sodiumMg: '188 mg',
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
        <DietMacroTotals totals={totals} testIDPrefix="menu" />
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
    for (const prefix of [
      'overview-meal',
      'diet-meal-total-macro',
      'diet-day-total-macro',
      'menu',
    ])
      expectNutritionRows(prefix);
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

test('calories use the number and unit styles of an Overview widget value', async () => {
  await render(
    <>
      <OverviewMetricCard
        metric={metricCardProjection('bodyMass', 70.4)}
        width={320}
      />
      <DietMacroTotals
        totals={mealNutritionTotals([item])}
        testIDPrefix="menu"
      />
    </>,
  );
  const styles = (value: string, unit: string) => {
    const number = screen.getByText(value);
    return [number, within(number).getByText(unit)].map(node =>
      StyleSheet.flatten(node.props.style),
    );
  };
  const calories = styles('0 kcal', 'kcal');
  expect(calories).toEqual(styles('70.4 kg', 'kg'));
  expect(calories).toMatchObject([
    { fontSize: 38, fontWeight: '700', fontVariant: ['tabular-nums'] },
    { fontSize: 22, fontWeight: '400' },
  ]);
});
