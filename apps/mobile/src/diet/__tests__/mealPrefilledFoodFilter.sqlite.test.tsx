import '../../../test-support/mocks/memoryDatabase';
import '../../../test-support/mocks/safeArea';
import { emptyMealNutrients, type MealMenuItem } from '@orot/domain';
import {
  createCustomFood,
  listCustomFoods,
  readMeal,
  runMigrations,
} from '@orot/storage';
import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import {
  openSqliteTestDatabase,
  openSynchronousSqliteTestDatabase,
} from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { t } from '../../i18n';
import { createNutritionReferenceSearch } from '../../nutritionReference/nutritionReferenceSearch';
import { foodSearchName } from '../../nutritionReference/foodSearchName';
import { openLocalAgentMemoryDatabase } from '../../storage/secureDatabase';
import { searchLocalMealFoods } from '../localMealFoodSearch';
import { manualMenuItem } from '../mealEdits';
import { searchMealFoods } from '../mealFoodSearch';
import { seedMealFoodPortionEditor } from '../testSupport/mealFoodPortionEditorFixture';

jest.mock('../localMealFoodSearch', () => ({
  searchLocalMealFoods: jest.fn(),
}));

const id = 'prefilled-food-filter';
let connection: ReturnType<typeof openSqliteTestDatabase>;
beforeEach(async () => {
  jest.mocked(searchLocalMealFoods).mockClear();
  connection = openSqliteTestDatabase(':memory:');
  await runMigrations(connection.database);
  jest
    .mocked(openLocalAgentMemoryDatabase)
    .mockResolvedValue(connection.database);
});
afterEach(() => connection.close());

const roll = {
  ...manualMenuItem('합성 비타 음료'),
  nameSource: 'ai' as const,
  portion: 0.5,
  sharePeople: 3,
  shareTotal: 1.5,
};

test.each([true, false])(
  'prefilled linking searches every category and proves the existing measured split: %s',
  async coherent => {
    const title = '합성 비타 음료';
    const beverage = title + ' 병제품';
    const dish = title + ' 조리식';
    const raw = title + ' 원료';
    const personal = title + ' 개인 항목';
    const previous: MealMenuItem = {
      ...roll,
      name: title,
      enteredQuantity: { value: 76, unit: 'ml' },
      ...(coherent
        ? {
            servingAmount: 152,
            servingUnit: 'ml' as const,
            portion: 0.17,
            shareTotal: 0.5,
          }
        : {}),
    };
    const db = openSynchronousSqliteTestDatabase(':memory:');
    const saved = async () =>
      (await readMeal(connection.database, id))?.meal.menuItems;
    try {
      const { writeReferenceDatabase } =
        require('../../../../../scripts/nutrition-reference/database.mjs') as {
          writeReferenceDatabase(
            db: ReturnType<typeof openSynchronousSqliteTestDatabase>,
            records: readonly object[],
            options: { indexMode: string; metadata: { dataVersion: string } },
          ): void;
        };
      writeReferenceDatabase(
        db,
        [dish, raw, beverage].map((name, kind) => ({
          code: 'synthetic-food-' + kind,
          name,
          kind,
          searchName: foodSearchName(name),
          source: 'synthetic fixture',
          representative: null,
          representativeSearchName: null,
          category: null,
          manufacturer: null,
          foodWeight: null,
          createdOn: null,
          nutrientBasis: '100ml',
          servingReference: '200ml',
          nutrients: [5000, ...Array.from({ length: 9 }, () => null)],
        })),
        {
          indexMode: 'trigram',
          metadata: { dataVersion: 'kr-food-2099-01-01' },
        },
      );
      const reference = await createNutritionReferenceSearch({
        execute: async (sql, parameters = []) => ({
          rows: db.prepare(sql).all(...parameters),
        }),
      });
      const now = '2099-01-01T00:00:00.000Z';
      await createCustomFood(connection.database, {
        id: 'synthetic-personal-food',
        name: personal,
        servingLabel: '100 mL',
        servingAmount: 100,
        servingUnit: 'ml',
        nutrients: { ...emptyMealNutrients(), energyKcal: 45 },
        source: 'user_custom',
        estimatedBy: null,
        createdAt: now,
        updatedAt: now,
        lastUsedAt: null,
      });
      const sources = {
        openReference: async () => reference,
        listCustomFoods: () => listCustomFoods(connection.database),
      };
      jest
        .mocked(searchLocalMealFoods)
        .mockImplementation((query, filter, signal) =>
          searchMealFoods(sources, query, filter, signal),
        );
      await seedMealFoodPortionEditor(connection.database, id, [previous]);

      await fireEvent.press(screen.getByTestId('diet-meal-food-search'));
      const input = await screen.findByTestId('diet-food-search-input');
      expect(input).toHaveDisplayValue('');
      await fireEvent.changeText(input, title);
      expect(await screen.findByText(beverage)).toBeVisible();
      await fireEvent.press(screen.getByTestId('diet-food-search-close'));

      jest.mocked(searchLocalMealFoods).mockClear();
      await fireEvent.press(
        await screen.findByTestId('diet-meal-menu-link-food-0'),
      );
      expect(
        await screen.findByTestId('diet-food-search-input'),
      ).toHaveDisplayValue(title);
      await waitFor(() =>
        expect(searchLocalMealFoods).toHaveBeenCalledWith(
          title,
          'all',
          expect.objectContaining({ aborted: false }),
        ),
      );
      expect(await screen.findByText(beverage)).toBeVisible();
      for (const label of [dish, raw, personal])
        expect(screen.getByText(label)).toBeVisible();
      for (const [filter, only] of [
        ['dish', dish],
        ['raw', raw],
        ['custom', personal],
        ['processed', beverage],
      ] as const) {
        await fireEvent.press(screen.getByTestId('diet-food-filter-' + filter));
        expect(await screen.findByText(only)).toBeVisible();
        for (const other of [dish, raw, personal, beverage]) {
          if (other !== only) expect(screen.queryByText(other)).toBeNull();
        }
      }
      expect(await saved()).toEqual([previous]);
      await fireEvent.press(screen.getByText(beverage));
      if (!coherent) {
        expect(
          await screen.findByText(t('diet.error.saveFailed')),
        ).toBeVisible();
        expect(screen.getByTestId('diet-food-search-input')).toBeVisible();
        expect(await saved()).toEqual([previous]);
        return;
      }
      await waitFor(() =>
        expect(screen.queryByTestId('diet-food-search-input')).toBeNull(),
      );
      expect(await saved()).toMatchObject([
        {
          name: title,
          nameSource: 'ai',
          enteredQuantity: previous.enteredQuantity,
          portion: 0.13,
          sharePeople: 3,
          shareTotal: 0.38,
          servingAmount: 200,
          servingUnit: 'ml',
          foodRef: { kind: 'official_db', code: 'synthetic-food-2' },
        },
      ]);
    } finally {
      db.close();
    }
  },
);
