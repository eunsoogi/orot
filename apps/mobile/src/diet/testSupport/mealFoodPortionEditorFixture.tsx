import {
  newMealFromPhotos,
  type MealEntry,
  type MealMenuItem,
} from '@orot/domain';
import { insertMeal, readMeal } from '@orot/storage';
import { StyleSheet } from 'react-native';
import {
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react-native';
import type { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { MealFoodEditor } from '../MealFoodEditor';
import { preparedPhoto } from './dietTestSupport';

export { changeUnit } from './mealFoodUnitTestSupport';

/** Opens the production food editor backed by the supplied migrated test connection. */
export async function seedMealFoodPortionEditor(
  database: ReturnType<typeof openSqliteTestDatabase>['database'],
  mealId: string,
  menuItems: readonly MealMenuItem[],
) {
  const photo = preparedPhoto('a');
  const meal = {
    ...newMealFromPhotos(mealId, [photo], '2026-12-12T03:00:00.000Z'),
    menuItems: [...menuItems],
    partySize: 2,
  };
  await insertMeal(database, meal, [{ ...photo, mealId, order: 0 }]);
  const onChanged = jest.fn();
  const editor = (current: MealEntry) => (
    <MealFoodEditor
      meal={current}
      disabled={false}
      onChanged={onChanged}
      onSave={jest.fn()}
    />
  );
  const persisted = await readMeal(database, mealId);
  if (!persisted) throw new Error('Missing seeded meal');
  const view = await render(editor(persisted.meal));
  return {
    async saveAndRefresh() {
      await fireEvent.press(screen.getByRole('button', { name: '저장' }));
      expect(onChanged).toHaveBeenCalledTimes(1);
      onChanged.mockClear();
      const stored = await readMeal(database, mealId);
      if (!stored) throw new Error('Missing saved meal');
      await view.rerender(editor(stored.meal));
      return stored.meal.menuItems[0];
    },
  };
}
export const portionLabel = '내가 먹은 양';
export const personalAmount = (portion: string) =>
  expect(
    screen.getByTestId('diet-food-personal-amount', {
      includeHiddenElements: true,
    }),
  ).toHaveTextContent(portion);
export async function openAmount(label: string) {
  await fireEvent.press(screen.getByRole('button', { name: label }));
  await screen.findByRole('button', { name: '저장' });
}

export function expectMatchingRecordedAmount(
  input: ReturnType<typeof screen.getByLabelText>,
) {
  const entered = StyleSheet.flatten(input.props.style);
  const recorded = screen.getByTestId('diet-food-personal-amount', {
    includeHiddenElements: true,
  });
  expect(recorded).toHaveStyle({
    fontSize: entered.fontSize,
    fontWeight: entered.fontWeight,
    textAlign: 'left',
  });
  expect(recorded.parent).toHaveStyle({ alignItems: 'flex-start' });
}

export function expectPortionPillInput(
  input: ReturnType<typeof screen.getByLabelText>,
) {
  const pill = within(screen.getByTestId('diet-food-amount-pill'));
  expect(pill.getByLabelText(portionLabel)).toBe(input);
  expect(input).toHaveProp('keyboardType', 'decimal-pad');
}
