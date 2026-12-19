import {
  emptyMealNutrients,
  newMealFromPhotos,
  type MealMenuItem,
} from '@orot/domain';
import {
  createCustomFood,
  insertMeal,
  readCustomFood,
  readMeal,
  type SqlDatabase,
} from '@orot/storage';
import {
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react-native';
import { t } from '../../i18n';
import { openMigratedMemoryDatabase } from '../../../test-support/withMigratedDatabase';
import { openLocalAgentMemoryDatabase } from '../../storage/secureDatabase';
import { NavigationGeometryProvider } from '../../navigation/NavigationGeometryProvider';
import type { NavigationGeometryPayload } from '../../navigation/navigationGeometry';
import {
  dividedGeometry,
  openGeometry,
} from '../../navigation/testSupport/navigationOpenGeometry';
import { leftSplitGeometry } from '../../navigation/testSupport/navigationSplitGeometry';
import { MealDetailRoute } from '../MealDetailRoute';
import { createDietRepository } from '../dietRepository';
import { createDietSession } from '../dietSession';
import { manualMenuItem } from '../mealEdits';
import { mealPhotoNative } from '../mealPhotoNative';
import { DietProviders } from './dietScreenSupport';
import { fakeNative, preparedPhoto } from './dietTestSupport';

const mealId = 'synthetic-portion-meal';
export const item = {
  ...manualMenuItem('합성 콘스낵'),
  nutritionSource: 'official_db' as const,
  foodRef: {
    kind: 'official_db' as const,
    code: 'synthetic',
    dataVersion: 'kr-food-2026-12-01',
  },
  servingLabel: '100 mL',
  servingAmount: 100,
  servingUnit: 'ml' as const,
  enteredQuantity: { value: 100, unit: 'ml' as const },
  nutrientsPerServing: { ...emptyMealNutrients(), energyKcal: 2 },
};

export const cases = [
  ['left split', 'left', leftSplitGeometry],
  ['right split', 'right', dividedGeometry],
  ['expanded', 'right', openGeometry],
] as const;

export async function mountMeal(
  custom?: Parameters<typeof createCustomFood>[1],
  file?: {
    readonly database: SqlDatabase;
    readonly reopen?: boolean;
    readonly item?: MealMenuItem;
  },
) {
  const connection = file ?? (await openMigratedMemoryDatabase());
  const database = connection.database;
  jest.mocked(openLocalAgentMemoryDatabase).mockResolvedValue(database);
  if (!file?.reopen) {
    if (custom) await createCustomFood(database, custom);
    const photo = preparedPhoto('a');
    const meal = {
      ...newMealFromPhotos(mealId, [photo], photo.capturedAt),
      menuItems: [file?.item ?? item],
    };
    await insertMeal(database, meal, [{ ...photo, mealId, order: 0 }]);
  }
  const { native } = fakeNative();
  jest.mocked(mealPhotoNative).mockReturnValue(native);
  const session = createDietSession();
  session.update({ openMealId: mealId });
  const repository = createDietRepository(async () => database, native);
  const view = await render(
    <NavigationGeometryProvider>
      <DietProviders repository={repository} session={session}>
        <MealDetailRoute
          actions={{
            push: () => null,
            replace: () => null,
            onBack: async () => true,
            onHome: async () => true,
          }}
        />
      </DietProviders>
    </NavigationGeometryProvider>,
  );
  return {
    custom: (id: string) => readCustomFood(database, id),
    item: async () => (await readMeal(database, mealId))?.meal.menuItems[0],
    close: async () => {
      await view.unmount();
      if ('close' in connection) connection.close();
    },
  };
}

export const bodySave = (query: 'queryByRole' | 'getByRole') =>
  within(screen.getByTestId('diet-food-portion-action'))[query]('button', {
    name: '저장',
  });

export async function openPortion() {
  await fireEvent.press(await screen.findByTestId('diet-meal-menu-serving-0'));
  return screen.findByTestId('diet-food-search-surface');
}

export async function measurePortion(
  geometry: NavigationGeometryPayload,
  measured = geometry.viewportBounds ?? geometry.windowBounds,
) {
  const surface = screen.getByTestId('diet-food-search-surface');
  if (!surface.parent) throw new Error('Missing modal-local geometry owner.');
  await fireEvent(
    within(surface.parent).getByTestId('navigation-window-geometry-sensor', {
      includeHiddenElements: true,
    }),
    'geometryChange',
    {
      nativeEvent: geometry,
    },
  );
  const frame = surface.children.find(
    child => typeof child !== 'string' && child.props.onLayout,
  );
  if (!frame || typeof frame === 'string')
    throw new Error('Missing modal-local layout owner.');
  await fireEvent(frame, 'layout', {
    nativeEvent: { layout: measured },
  });
}

const phone = {
  windowBounds: { x: 0, y: 0, width: 390, height: 760 },
  safeAreaInsets: { top: 59, left: 0, right: 0, bottom: 34 },
  reservedRegionsSupported: true,
  reservedRegions: [],
  hasHinge: false,
} as const;
export async function openCompactMealNutritionSnapshot() {
  await fireEvent(
    screen.getByTestId('navigation-window-geometry-sensor', {
      includeHiddenElements: true,
    }),
    'geometryChange',
    { nativeEvent: phone },
  );
  await openPortion();
  await measurePortion(phone);
  await fireEvent.press(
    screen.getByRole('button', { name: t('diet.food.editNutrition') }),
  );
  await screen.findByTestId('diet-food-nutrition-form');
}
