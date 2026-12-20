import '../../../test-support/mocks/safeArea';
import {
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react-native';
import { emptyMealNutrients, newMealFromPhotos } from '@orot/domain';
import { StyleSheet } from 'react-native';
import { MealFoodEditor } from '../MealFoodEditor';
import { searchLocalMealFoods } from '../localMealFoodSearch';
import type { MealFoodSearchResult } from '../mealFoodSearch';
import { preparedPhoto } from '../testSupport/dietTestSupport';

jest.mock('../localMealFoodSearch', () => ({
  searchLocalMealFoods: jest.fn(),
}));

function publicFood(
  name: string,
  manufacturer: string | null,
  servingReference: string,
  energyKcal: number | null,
): Extract<MealFoodSearchResult, { kind: 'public' }> {
  return {
    kind: 'public',
    food: {
      name,
      code: name,
      dataVersion: 'kr-food-2026-12-12',
      kind: 'processed',
      representativeName: null,
      category: null,
      manufacturer,
      sourceName: null,
      servingReference,
      foodWeight: null,
      nutrientBasis: servingReference,
      nutrients: { ...emptyMealNutrients(), energyKcal },
      createdOn: null,
      match: 'exact',
    },
  };
}

async function openStockSearch(results: MealFoodSearchResult[]) {
  jest.mocked(searchLocalMealFoods).mockResolvedValue(results);
  const meal = newMealFromPhotos(
    'synthetic-search-meal',
    [preparedPhoto('a')],
    '2026-12-18T03:00:00.000Z',
  );
  await render(
    <MealFoodEditor
      meal={meal}
      disabled={false}
      onSave={jest.fn()}
      onChanged={jest.fn()}
    />,
  );
  await fireEvent.press(screen.getByTestId('diet-meal-food-search'));
  const viewport = await screen.findByTestId('diet-food-search-screen');
  await fireEvent.changeText(
    within(viewport).getByTestId('diet-food-search-input'),
    '합성',
  );
  return viewport;
}

test('configures one inset owner and keeps the last result action wired', async () => {
  const last = publicFood('마지막 합성 음식', null, '360 g', 29);
  const viewport = await openStockSearch([
    ...Array.from({ length: 14 }, (_, index) =>
      publicFood(`앞쪽 합성 음식 ${index}`, null, '100 g', 10),
    ),
    last,
  ]);
  const row = await within(viewport).findByText(last.food.name);
  expect(viewport).toHaveProp('automaticallyAdjustContentInsets', false);
  expect(viewport).toHaveProp('contentInsetAdjustmentBehavior', 'never');
  expect(viewport).toHaveProp('automaticallyAdjustKeyboardInsets', true);
  expect(viewport).toHaveProp('keyboardShouldPersistTaps', 'handled');
  expect(viewport).toHaveStyle({ flex: 1 });
  let paddingBottom: number | undefined;
  for (let node = row.parent; node && node !== viewport; node = node.parent) {
    const padding = StyleSheet.flatten(node.props.style)?.paddingBottom;
    if (typeof padding === 'number') {
      paddingBottom = padding;
      break;
    }
  }
  expect(paddingBottom).toBe(0);
  await fireEvent.press(row);
  expect(
    await screen.findByRole('header', { name: last.food.name }),
  ).toBeVisible();
});

test('separates exact maker, serving and energy without rewriting the selected name', async () => {
  const named = publicFood(
    '탄산수 (650 mL) (합성제조)',
    '합성제조',
    '650 mL',
    0,
  );
  const brandless = publicFood('합성 샐러드 (채소)', null, '360 g', null);
  const otherSuffix = publicFood('합성 차 (다른 회사)', '합성제조', '90 g', 5);
  const viewport = await openStockSearch([named, otherSuffix, brandless]);
  const rows = within(viewport);
  const zero = await rows.findByRole('button', {
    name: '탄산수 (650 mL), 합성제조, 650 mL, 0킬로칼로리',
  });
  expect(within(zero).getByText('탄산수 (650 mL)')).toBeVisible();
  expect(within(zero).getByText('합성제조')).toBeVisible();
  expect(within(zero).getByText('650 mL')).toBeVisible();
  expect(within(zero).getByText('0 kcal')).toBeVisible();
  expect(within(zero).queryByText(named.food.name)).toBeNull();
  expect(rows.getByText(otherSuffix.food.name)).toBeVisible();
  const unknown = rows.getByRole('button', {
    name: '합성 샐러드 (채소), 360 g, 영양 정보 없음',
  });
  expect(within(unknown).getByText('360 g')).toBeVisible();
  expect(within(unknown).getByText('—')).toBeVisible();
  expect(within(unknown).queryByText('합성제조')).toBeNull();
  await fireEvent.press(zero);
  expect(
    await screen.findByRole('header', { name: named.food.name }),
  ).toBeVisible();
});
