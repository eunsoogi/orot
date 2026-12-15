import { emptyMealNutrients, mealNutritionTotals } from '@orot/domain';
import {
  readCustomFood,
  readMeal,
  runMigrations,
  writeCustomFood,
} from '@orot/storage';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { editMealFoodSnapshot } from '../mealFoodSnapshot';
import { manualMenuItem } from '../mealEdits';
import { openBundledNutritionReference } from '../../nutritionReference/openBundledNutritionReference';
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
jest.mock('../../nutritionReference/openBundledNutritionReference', () => ({
  openBundledNutritionReference: jest.fn(),
}));
jest.mock('../../storage/secureDatabase', () => ({
  openLocalAgentMemoryDatabase: jest.fn(),
}));

test.each([
  ['ml', '500', '475', 2.5, '500 mL', '475 mL'],
  ['g', '275', '260', 1.83, '275 g', '260 g'],
  ['servings', '2.5', '1.25', 2.5, '2.5인분', '1.25인분'],
] as const)(
  'a chosen %s input survives create, edit, meal list and reopen',
  async (unit, entered, edited, normalized, label, revisedLabel) => {
    const f = openSqliteTestDatabase(':memory:');
    jest.mocked(openLocalAgentMemoryDatabase).mockResolvedValue(f.database);
    try {
      await runMigrations(f.database);
      jest.mocked(openBundledNutritionReference).mockResolvedValue({
        dataVersion: 'synthetic',
        indexMode: 'none',
        readOrigin: async () => null,
        search: async () => [],
      });
      const food = {
        id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
        name: '합성 음식',
        servingLabel: unit === 'g' ? '150 g' : '200 mL',
        servingAmount: unit === 'g' ? 150 : 200,
        servingUnit: unit === 'g' ? ('g' as const) : ('ml' as const),
        nutrients: { ...emptyMealNutrients(), energyKcal: 90 },
        source: 'user_custom' as const,
        estimatedBy: null,
        createdAt: '2026-12-12T03:00:00.000Z',
        updatedAt: '2026-12-12T03:00:00.000Z',
        lastUsedAt: null,
      };
      await f.database.transaction(transaction =>
        writeCustomFood(transaction, food, 'create'),
      );
      expect(await readCustomFood(f.database, food.id)).toEqual(food);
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
      const spoken = (text: string) =>
        text.replace(/ mL$/, ' 밀리리터').replace(/ g$/, ' 그램');
      await fireEvent.changeText(amount(), entered);
      personalAmount(label);
      if (unit === 'g')
        expect(screen.getByLabelText('혼자 저장할 양 275 그램')).toBeVisible();
      const stored = await editor.saveAndRefresh();
      if (!stored) throw new Error('Missing saved food');
      expect(stored).toMatchObject({
        enteredQuantity: { value: Number(entered), unit },
        portion: normalized,
        sharePeople: null,
        shareTotal: null,
      });
      const energy = Math.round(normalized * 90);
      expect(mealNutritionTotals([stored])?.energyKcal.value).toBeCloseTo(
        normalized * 90,
        8,
      );
      await openAmount(`${food.name}, ${spoken(label)}, ${energy}킬로칼로리`);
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
        `${food.name}, ${spoken(revisedLabel)}`,
      );
      const list = await render(<MealCardMenuPills items={[changed]} />);
      expect(screen.getByText(`${food.name} ${revisedLabel}`)).toBeVisible();
      await list.unmount();
      const editedEnergy = Math.round(changed.portion * 90);
      await openAmount(
        `${food.name}, ${spoken(revisedLabel)}, ${editedEnergy}킬로칼로리`,
      );
      expect(amount()).toHaveDisplayValue(edited);
      expect(await editor.saveAndRefresh()).toEqual(changed);
    } finally {
      f.close();
    }
  },
);

test('a changed nutrition dimension keeps the original until choosing a new unit', async () => {
  const f = openSqliteTestDatabase(':memory:');
  jest.mocked(openLocalAgentMemoryDatabase).mockResolvedValue(f.database);
  try {
    await runMigrations(f.database);
    const item = {
      ...manualMenuItem('합성 음식'),
      nutritionSource: 'user_custom' as const,
      servingAmount: 200,
      servingUnit: 'ml' as const,
      servingLabel: '200 mL',
      enteredQuantity: { value: 500, unit: 'ml' as const },
      portion: 2.5,
    };
    const changed = editMealFoodSnapshot(item, {
      ...item,
      servingAmount: 150,
      servingUnit: 'g',
      servingLabel: '150 g',
    });
    const editor = await seedMealFoodPortionEditor(f.database, 'meal', [
      changed,
    ]);
    const open = () => openAmount('합성 음식, 500 밀리리터, 영양 정보 없음');
    const amount = () => screen.getByLabelText(portionLabel);
    await open();
    expect(amount()).toHaveDisplayValue('500');
    expect(amount()).toHaveProp('editable', false);
    expect(await editor.saveAndRefresh()).toEqual(changed);

    await open();
    await changeUnit(1);
    expect(amount()).toHaveDisplayValue('');
    await fireEvent.changeText(amount(), '275');
    personalAmount('275 g');
    expect(screen.getByLabelText('혼자 저장할 양 275 그램')).toBeVisible();
    expect(await editor.saveAndRefresh()).toMatchObject({
      enteredQuantity: { value: 275, unit: 'g' },
      servingUnit: 'g',
      portion: 1.83,
    });
  } finally {
    f.close();
  }
});

test('an explicit serving switch uses the changed same-dimension basis consistently', async () => {
  const f = openSqliteTestDatabase(':memory:');
  jest.mocked(openLocalAgentMemoryDatabase).mockResolvedValue(f.database);
  try {
    await runMigrations(f.database);
    const item = {
      ...manualMenuItem('합성 음료'),
      nutritionSource: 'user_custom' as const,
      servingAmount: 200,
      servingUnit: 'ml' as const,
      servingLabel: '200 mL',
      enteredQuantity: { value: 500, unit: 'ml' as const },
      nutrientsPerServing: { ...emptyMealNutrients(), energyKcal: 90 },
      portion: 2.5,
    };
    const corrected = editMealFoodSnapshot(item, {
      ...item,
      servingAmount: 100,
      servingLabel: '100 mL',
    });
    const editor = await seedMealFoodPortionEditor(f.database, 'meal', [
      corrected,
    ]);
    const open = () => openAmount('합성 음료, 500 밀리리터, 225킬로칼로리');
    await open();
    expect(screen.getByLabelText(portionLabel)).toHaveDisplayValue('500');
    expect(await editor.saveAndRefresh()).toEqual(corrected);

    await open();
    await changeUnit(0);
    expect(screen.getByLabelText(portionLabel)).toHaveDisplayValue('5');
    personalAmount('5인분');
    expect(
      screen.getByTestId('diet-food-portion-macro-energyKcal'),
    ).toHaveTextContent('열량450 kcal');
    const switched = await editor.saveAndRefresh();
    if (!switched) throw new Error('Missing changed food');
    expect(switched).toMatchObject({
      portion: 5,
      enteredQuantity: { unit: 'servings', value: 5 },
    });
    expect(mealNutritionTotals([switched])?.energyKcal.value).toBe(450);
    await openAmount('합성 음료, 5인분, 450킬로칼로리');
    expect(screen.getByLabelText(portionLabel)).toHaveDisplayValue('5');
  } finally {
    f.close();
  }
});
