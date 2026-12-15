import { emptyMealNutrients, mealNutritionTotals } from '@orot/domain';
import { readMeal, runMigrations, writeCustomFood } from '@orot/storage';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { openLocalAgentMemoryDatabase } from '../../storage/secureDatabase';
import {
  MealCardMenuPills,
  mealCardMenuAccessibilityLabel,
} from '../MealCardMenuPills';
import {
  changeUnit,
  openAmount,
  personalAmount,
  portionLabel,
  seedMealFoodPortionEditor,
} from '../testSupport/mealFoodPortionEditorFixture';

jest.mock(
  'react-native-safe-area-context',
  () => jest.requireActual('react-native-safe-area-context/jest/mock').default,
);
jest.mock('../../storage/secureDatabase', () => ({
  openLocalAgentMemoryDatabase: jest.fn(),
}));

test.each([
  ['ml', '500', '475', 2.5, '500 mL', '475 mL'],
  ['g', '260', '275', 1.3, '260 g', '275 g'],
  ['servings', '2.5', '1.25', 2.5, '2.5인분', '1.25인분'],
] as const)(
  'a chosen %s input survives create, edit, meal list and reopen',
  async (unit, entered, edited, normalized, label, revisedLabel) => {
    const f = openSqliteTestDatabase(':memory:');
    jest.mocked(openLocalAgentMemoryDatabase).mockResolvedValue(f.database);
    try {
      await runMigrations(f.database);
      const food = {
        id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
        name: '합성 음식',
        servingLabel: unit === 'g' ? '200 g' : '200 mL',
        servingAmount: 200,
        servingUnit: unit === 'g' ? ('g' as const) : ('ml' as const),
        nutrients: { ...emptyMealNutrients(), energyKcal: 90 },
        source: 'user_custom' as const,
        estimatedBy: null,
        createdAt: '2026-12-12T03:00:00.000Z',
        updatedAt: '2026-12-12T03:00:00.000Z',
        lastUsedAt: null,
      };
      await writeCustomFood(f.database, food, 'create');
      const editor = await seedMealFoodPortionEditor(f.database, 'meal', []);
      await fireEvent.press(await screen.findByTestId('diet-meal-food-search'));
      await fireEvent.changeText(
        await screen.findByTestId('diet-food-search-input'),
        food.name,
      );
      await fireEvent.press(screen.getByRole('tab', { name: '내 음식' }));
      await fireEvent.press(await screen.findByText(food.name));
      await fireEvent.press(screen.getByRole('button', { name: '혼자' }));
      if (unit !== 'servings') await changeUnit(1);
      const amount = () => screen.getByLabelText(portionLabel);
      await fireEvent.changeText(amount(), entered);
      personalAmount(label);
      const stored = await editor.saveAndRefresh();
      if (!stored) throw new Error('Missing saved food');
      expect(stored).toMatchObject({
        enteredQuantity: { value: Number(entered), unit },
        portion: normalized,
        sharePeople: null,
        shareTotal: null,
      });
      const energy = Math.round(normalized * 90);
      expect(mealNutritionTotals([stored])?.energyKcal.value).toBe(
        normalized * 90,
      );
      await openAmount(`${food.name}, ${label}, ${energy}킬로칼로리`);
      expect(amount()).toHaveDisplayValue(entered);
      await fireEvent.changeText(amount(), edited);
      personalAmount(revisedLabel);
      const changed = await editor.saveAndRefresh();
      if (!changed) throw new Error('Missing edited food');
      expect(changed.enteredQuantity).toEqual({ value: Number(edited), unit });
      expect((await readMeal(f.database, 'meal'))?.meal.menuItems[0]).toEqual(
        changed,
      );
      expect(mealCardMenuAccessibilityLabel(changed)).toBe(
        `${food.name}, ${revisedLabel}`,
      );
      const list = await render(<MealCardMenuPills items={[changed]} />);
      expect(screen.getByText(`${food.name} · ${revisedLabel}`)).toBeVisible();
      await list.unmount();
      const editedEnergy = Math.round(changed.portion * 90);
      await openAmount(
        `${food.name}, ${revisedLabel}, ${editedEnergy}킬로칼로리`,
      );
      expect(amount()).toHaveDisplayValue(edited);
      expect(await editor.saveAndRefresh()).toEqual(changed);
    } finally {
      f.close();
    }
  },
);
