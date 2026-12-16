import '../../../test-support/mocks/memoryDatabase';
import '../../../test-support/mocks/navigationLeaveRegistration';
import '../../../test-support/mocks/safeArea';
import '../testSupport/mockMealPhotoNative';
import { emptyMealNutrients, newMealFromPhotos } from '@orot/domain';
import { insertMeal, readMeal, runMigrations } from '@orot/storage';
import {
  act,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react-native';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { openLocalAgentMemoryDatabase } from '../../storage/secureDatabase';
import { NavigationGeometryProvider } from '../../navigation/NavigationGeometryProvider';
import type { NavigationGeometryPayload } from '../../navigation/navigationGeometry';
import {
  dividedGeometry,
  openGeometry,
} from '../../navigation/testSupport/navigationOpenGeometry';
import { leftSplitGeometry } from '../../navigation/testSupport/navigationSplitGeometry';
import { navigationText } from '../../i18n/navigation';
import { MealDetailRoute } from '../MealDetailRoute';
import { createDietRepository } from '../dietRepository';
import { createDietSession } from '../dietSession';
import { manualMenuItem } from '../mealEdits';
import { mealPhotoNative } from '../mealPhotoNative';
import { DietProviders } from '../testSupport/dietScreenSupport';
import { fakeNative, preparedPhoto } from '../testSupport/dietTestSupport';

const mealId = 'synthetic-portion-meal';
const item = {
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

const cases = [
  ['left split', 'left', leftSplitGeometry],
  ['right split', 'right', dividedGeometry],
  ['expanded', 'right', openGeometry],
] as const;

async function mountMeal() {
  const connection = openSqliteTestDatabase(':memory:');
  await runMigrations(connection.database);
  jest
    .mocked(openLocalAgentMemoryDatabase)
    .mockResolvedValue(connection.database);
  const photo = preparedPhoto('a');
  const meal = {
    ...newMealFromPhotos(mealId, [photo], photo.capturedAt),
    menuItems: [item],
  };
  await insertMeal(connection.database, meal, [{ ...photo, mealId, order: 0 }]);
  const { native } = fakeNative();
  jest.mocked(mealPhotoNative).mockReturnValue(native);
  const session = createDietSession();
  session.update({ openMealId: mealId });
  const repository = createDietRepository(
    async () => connection.database,
    native,
  );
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
    item: async () =>
      (await readMeal(connection.database, mealId))?.meal.menuItems[0],
    close: async () => {
      await view.unmount();
      connection.close();
    },
  };
}

const bodySave = (query: 'queryByRole' | 'getByRole') =>
  within(screen.getByTestId('diet-food-portion-action'))[query]('button', {
    name: '저장',
  });

async function openPortion() {
  await fireEvent.press(await screen.findByTestId('diet-meal-menu-serving-0'));
  return screen.findByTestId('diet-food-search-surface');
}

async function measurePortion(
  geometry: NavigationGeometryPayload,
  measured = geometry.viewportBounds ?? geometry.windowBounds,
) {
  const surface = screen.getByTestId('diet-food-search-surface');
  if (!surface.parent) throw new Error('Missing modal-local geometry owner.');
  await fireEvent(
    within(surface.parent).getByTestId('navigation-window-geometry-sensor'),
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

test.each(cases)(
  'existing catalog portion uses one physical rail on %s and keeps the SQLite save',
  async (_name, side, base) => {
    const fixture = await mountMeal();
    const { width, height } = base.windowBounds;
    const geometry = {
      ...base,
      navigationSide: side,
      navigationFrame: {
        x: side === 'left' ? 0 : width - 66,
        y: 64,
        width: 48,
        height: height - 128,
      },
    };
    const contained = {
      ...geometry,
      viewportBounds: { ...base.windowBounds, y: 110, height: height - 110 },
    };
    try {
      await fireEvent(
        screen.getByTestId('navigation-window-geometry-sensor'),
        'geometryChange',
        {
          nativeEvent: {
            ...geometry,
            viewportBounds: {
              ...base.windowBounds,
              x: side === 'left' ? 72 : 0,
              width: width - 72,
            },
          },
        },
      );
      await openPortion();
      await measurePortion(contained);
      const dock = () => screen.getByTestId('diet-food-editor-back-surface');
      expect(dock()).toHaveProp('layoutMode', side);
      expect(dock().props.actions).toEqual([
        expect.objectContaining({ systemImageName: 'chevron.backward' }),
        expect.objectContaining({
          systemImageName: 'checkmark',
          testID: 'diet-food-portion-rail-save',
        }),
      ]);
      expect(dock().props.actions[1].primary).toBeUndefined();
      expect(bodySave('queryByRole')).toBeNull();
      expect(screen.getAllByRole('button', { name: '저장' })).toHaveLength(1);
      const staleAction = dock().props.onAction;
      const amount = () => screen.getByLabelText('내가 먹은 양');
      await fireEvent.changeText(amount(), '0');
      await fireEvent.press(screen.getByTestId('diet-food-portion-rail-save'));
      expect((await fixture.item())?.enteredQuantity).toEqual(
        item.enteredQuantity,
      );
      await fireEvent.changeText(amount(), '275');
      if (_name === 'expanded') {
        await measurePortion(geometry, {
          ...base.windowBounds,
          width: width - 40,
        });
      } else {
        await measurePortion({
          ...geometry,
          viewportBounds: { ...base.windowBounds, height: 80 },
        });
      }
      expect(dock()).toHaveProp('layoutMode', 'bottom');
      expect(bodySave('getByRole')).toBeEnabled();
      await act(() =>
        staleAction({ nativeEvent: { id: 'page:save-food-portion' } }),
      );
      expect((await fixture.item())?.enteredQuantity).toEqual(
        item.enteredQuantity,
      );
      await measurePortion(geometry);
      expect(amount()).toHaveDisplayValue('275');
      await fireEvent.press(
        screen.getByRole('button', {
          name: navigationText.back.accessibilityLabel,
        }),
      );
      expect((await fixture.item())?.enteredQuantity).toEqual(
        item.enteredQuantity,
      );
      await openPortion();
      await measurePortion(geometry);
      await fireEvent.changeText(amount(), '250');
      await fireEvent.press(screen.getByTestId('diet-food-portion-rail-save'));
      expect(await fixture.item()).toMatchObject({
        enteredQuantity: { value: 250, unit: 'ml' },
        portion: 2.5,
        foodRef: item.foodRef,
      });
      expect(screen.queryByTestId('diet-food-search-surface')).toBeNull();
    } finally {
      await fixture.close();
    }
  },
);

test('compact existing portion keeps the original body Save', async () => {
  const fixture = await mountMeal();
  try {
    await openPortion();
    expect(screen.getByTestId('diet-food-editor-back-surface')).toHaveProp(
      'layoutMode',
      'bottom',
    );
    expect(screen.queryByTestId('diet-food-portion-rail-save')).toBeNull();
    expect(bodySave('getByRole')).toBeEnabled();
  } finally {
    await fixture.close();
  }
});
