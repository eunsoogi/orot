import {
  dayNutritionTotals,
  emptyMealNutrients,
  MealMenuItemSchema,
  mealNutritionTotals,
  type MealMenuItem,
} from '@orot/domain';
import {
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react-native';
import { searchLocalMealFoods } from '../localMealFoodSearch';
import { mealFoodServingLabel } from '../mealFoodDisplay';
import { measuredMealPortion } from '../mealFoodPortion';
import { MealFoodPortionPanel } from '../MealFoodPortionPanel';
import { MealFoodSearchPanel } from '../MealFoodSearchPanel';
import type { MealFoodSearchResult } from '../mealFoodSearch';
import { mealFoodSnapshot } from '../mealFoodSnapshot';
import { changeUnit } from '../testSupport/mealFoodUnitTestSupport';

jest.mock('../localMealFoodSearch', () => ({
  searchLocalMealFoods: jest.fn(),
}));

function rawResult(
  name: string,
  nutrientBasis: string | null,
  energyKcal: number,
): MealFoodSearchResult {
  return {
    kind: 'public',
    food: {
      name,
      code: name,
      dataVersion: 'kr-food-2026-12-12',
      kind: 'raw',
      representativeName: null,
      category: null,
      manufacturer: null,
      sourceName: null,
      servingReference: null,
      foodWeight: null,
      nutrientBasis,
      nutrients: { ...emptyMealNutrients(), energyKcal },
      createdOn: null,
      match: 'exact',
    },
  };
}

function rawFood(
  name: string,
  nutrientBasis: string | null,
  energyKcal: number,
) {
  return mealFoodSnapshot(rawResult(name, nutrientBasis, energyKcal));
}

test('search shows the original volume basis with mL', async () => {
  const tea = rawResult('녹차_추출', '100ml', 2);
  jest.mocked(searchLocalMealFoods).mockResolvedValue([tea]);
  await render(
    <MealFoodSearchPanel
      disabled={false}
      onChoose={jest.fn()}
      onNameOnly={jest.fn()}
      onDirect={jest.fn()}
      onCustomEdit={jest.fn()}
    />,
  );
  await fireEvent.changeText(
    screen.getByTestId('diet-food-search-input'),
    '녹차',
  );
  const result = await screen.findByRole('button', {
    name: '녹차_추출, 100 mL, 2킬로칼로리',
  });
  expect(within(result).getByText('100 mL')).toBeVisible();
  expect(within(result).getByText('2 kcal')).toBeVisible();
  expect(screen.queryByText(/공공 DB/)).toBeNull();
});

test.each([
  ['사과_생것', '100 g', 57, 'g', '200', 2, 114],
  ['녹차_추출', '100 mL', 2, 'ml', '150', 1.5, 3],
] as const)(
  '%s displays the original basis and saves only the matching measured portion',
  async (name, basis, kcal, unit, amount, portion, eaten) => {
    const item = rawFood(name, basis, kcal);
    const onSave = jest.fn();
    await render(
      <MealFoodPortionPanel
        item={item}
        partySize={null}
        onSave={onSave}
        saving={false}
      />,
    );
    expect(screen.getByLabelText('내가 먹은 양')).toHaveDisplayValue('1');
    expect(screen.queryByText(/공공 DB/)).toBeNull();
    expect(
      measuredMealPortion(item, Number(amount), unit === 'ml' ? 'g' : 'ml'),
    ).toBeNull();
    await changeUnit(1);
    expect(screen.getByLabelText('내가 먹은 양')).toHaveDisplayValue('100');
    await fireEvent.changeText(screen.getByLabelText('내가 먹은 양'), amount);
    expect(
      screen.getByTestId('diet-food-portion-macro-energyKcal'),
    ).toHaveTextContent(`열량${eaten} kcal`);
    await fireEvent.press(screen.getByRole('button', { name: '저장' }));
    expect(onSave).toHaveBeenCalledTimes(1);
    expect(onSave).toHaveBeenCalledWith({
      ...item,
      portion,
      enteredQuantity: { unit, value: Number(amount) },
    });
    expect(item).toMatchObject({
      servingAmount: 100,
      servingUnit: unit,
      nutrientsPerServing: { energyKcal: kcal },
    });
  },
);

test('apple and green tea total 117 kcal in one meal or across the day', () => {
  const apple = rawFood('사과_생것', '100 g', 57);
  const tea = rawFood('녹차_추출', '100 mL', 2);
  const items = [
    { ...apple, ...measuredMealPortion(apple, 200, 'g') },
    { ...tea, ...measuredMealPortion(tea, 150, 'ml') },
  ];
  const expected = { value: 117, counted: 2, foods: 2 };
  expect(mealNutritionTotals(items)?.energyKcal).toMatchObject(expected);
  expect(
    dayNutritionTotals(items.map(item => ({ menuItems: [item] })))?.energyKcal,
  ).toMatchObject(expected);
});

test('an unknown new public basis hides measured fields and contributes no nutrition', async () => {
  const unknown = rawFood('채소', '기준량 불명', 50);
  await render(
    <MealFoodPortionPanel
      item={unknown}
      partySize={null}
      onSave={jest.fn()}
      saving={false}
    />,
  );
  expect(screen.getByLabelText('내가 먹은 양')).toHaveDisplayValue('1');
  expect(
    screen.getByTestId('diet-food-portion-macro-energyKcal'),
  ).toHaveTextContent('열량- kcal');
  expect(unknown).toMatchObject({
    servingAmount: null,
    servingUnit: null,
    servingLabel: '기준량 불명',
    foodRef: { code: '채소', dataVersion: 'kr-food-2026-12-12' },
    nutrientsPerServing: emptyMealNutrients(),
  });
  const zero = rawFood('물', '100 mL', 0);
  expect(mealNutritionTotals([unknown, zero])?.energyKcal).toMatchObject({
    value: 0,
    counted: 1,
    foods: 2,
  });
});

test('saved values survive a reference update and older ml labels are formatted only for display', () => {
  const tea = rawFood('녹차_추출', '100 mL', 2);
  const saved = MealMenuItemSchema.parse({
    ...tea,
    servingLabel: '100 ml',
    portion: 1.5,
  });
  expect(rawFood('녹차_추출', '100 mL', 9).nutrientsPerServing.energyKcal).toBe(
    9,
  );
  expect(mealFoodServingLabel(saved)).toBe('100 mL');
  expect(saved.servingLabel).toBe('100 ml');
  expect(mealNutritionTotals([saved])?.energyKcal.value).toBe(3);

  const personal: MealMenuItem = {
    ...saved,
    nutritionSource: 'user_custom',
    foodRef: { kind: 'custom_food', id: 'item' },
  };
  expect(mealFoodServingLabel(personal)).toBe('100 ml');
  const perPiece = {
    ...personal,
    servingAmount: null,
    servingUnit: null,
    servingLabel: '1개',
  };
  expect(mealNutritionTotals([perPiece])?.energyKcal.value).toBe(3);
});

test('legacy single-diner sharing survives unit-only Save, but explicit solo clears it', async () => {
  const item = {
    ...rawFood('녹차', '100 mL', 2),
    portion: 1.5,
    sharePeople: 1,
    shareTotal: 1.5,
  };
  const onSave = jest.fn();
  await render(
    <MealFoodPortionPanel
      item={item}
      partySize={null}
      onSave={onSave}
      saving={false}
    />,
  );
  await changeUnit(1);
  expect(screen.getByLabelText('내가 먹은 양')).toHaveDisplayValue('150');
  await fireEvent.press(screen.getByRole('button', { name: '저장' }));
  expect(onSave).toHaveBeenNthCalledWith(1, {
    ...item,
    enteredQuantity: { unit: 'ml', value: 150 },
  });
  await fireEvent.press(screen.getByRole('button', { name: '혼자' }));
  await fireEvent.press(screen.getByRole('button', { name: '저장' }));
  expect(onSave).toHaveBeenNthCalledWith(2, {
    ...item,
    sharePeople: null,
    shareTotal: null,
    enteredQuantity: { unit: 'ml', value: 150 },
  });
});

test('measured presets state their unit and use the exact visible quantity', async () => {
  await render(
    <MealFoodPortionPanel
      item={rawFood('녹차', '299 mL', 2)}
      partySize={null}
      onSave={jest.fn()}
      saving={false}
    />,
  );
  await changeUnit(1);
  for (const value of [100, 200, 300, 400])
    expect(screen.getByText(`${value} mL`)).toBeVisible();
  const preset = screen.getByRole('button', { name: '400 밀리리터' });
  await fireEvent.press(preset);
  expect(preset).toBeSelected();
  expect(screen.getByLabelText('내가 먹은 양')).toHaveDisplayValue('400');
  expect(screen.getByRole('header', { name: '영양' })).toBeVisible();
  expect(screen.getAllByRole('button', { name: '저장' })).toHaveLength(1);
});
