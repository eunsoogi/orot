import '../../../test-support/mocks/memoryDatabase';
import '../../../test-support/mocks/navigationLeaveRegistration';
import '../../../test-support/mocks/safeArea';
import '../testSupport/mockMealPhotoNative';
import { fireEvent, screen, within } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';
import { t } from '../../i18n';
import type { NavigationGlassSurfaceProps } from '../../navigation/NavigationGlassSurface';
import {
  NAVIGATION_CONTEXTUAL_RAIL_CONTROL_HEIGHT,
  NAVIGATION_CONTEXTUAL_RAIL_STACK_SPACING,
} from '../../navigation/navigationRootLayout';
import {
  cases,
  item,
  measurePortion,
  mountMeal,
  openPortion,
} from '../testSupport/mealDetailFoodRailFixture';

jest.mock('../../nutritionReference/openBundledNutritionReference', () => ({
  openBundledNutritionReference: jest.fn(async () => ({
    dataVersion: 'synthetic',
    indexMode: 'none',
    readOrigin: async () => null,
    search: async () => [],
  })),
}));

const dockID = 'diet-food-editor-back-surface';
const closeID = 'diet-food-editor-back';
const saveID = 'diet-food-nutrition-rail-save';
const mockDocks = new Map<string, NavigationGlassSurfaceProps>();

// Mount the real React fallback only at the editor's glass boundary. Capture
// the same props supplied to UIKit without simulating native frames.
jest.mock('../../navigation/NavigationGlassSurface', () => {
  const main = jest.requireActual('../../navigation/NavigationGlassSurface');
  const { NavigationGlassFallbackSurface } = jest.requireActual(
    '../../navigation/NavigationGlassFallbackSurface',
  );
  return {
    ...main,
    NavigationGlassSurface: (props: NavigationGlassSurfaceProps) => {
      if (props.testID === 'diet-food-editor-back-surface') {
        mockDocks.set(props.testID, props);
        return <NavigationGlassFallbackSurface {...props} />;
      }
      return <main.NavigationGlassSurface {...props} />;
    },
  };
});

test.each(cases)(
  'saved meal nutrition uses the shared pitch in the measured %s modal',
  async (mode, side, fixture) => {
    mockDocks.clear();
    const meal = await mountMeal();
    const window = fixture.windowBounds;
    // A page sheet can shorten a real lane without cutting across its axis.
    const viewport =
      mode === 'expanded'
        ? window
        : { ...window, y: window.y + 80, height: window.height - 120 };
    const windowEdge = side === 'left' ? 0 : 18;
    const geometry = {
      ...fixture,
      viewportBounds: viewport,
      navigationSide: side,
      navigationFrame: {
        x: side === 'left' ? windowEdge : window.width - 48 - windowEdge,
        y: 64,
        width: 48,
        height: window.height - 128,
      },
    };
    try {
      await openPortion();
      await fireEvent.press(
        screen.getByRole('button', { name: t('diet.food.editNutrition') }),
      );
      const form = within(
        await screen.findByTestId('diet-food-nutrition-form'),
      );
      await measurePortion(geometry);
      const dock = within(screen.getByTestId(dockID));
      const props = mockDocks.get(dockID);
      expect(props).toMatchObject({
        isPageDock: true,
        layoutMode: side,
        railRightInset: windowEdge,
        railAvailableHeight: viewport.height,
      });
      const buttons = dock.getAllByRole('button');
      expect(buttons.map(button => button.props.testID)).toEqual([
        closeID,
        saveID,
      ]);
      expect(buttons[0]!.parent).toBe(buttons[1]!.parent);
      const stack = StyleSheet.flatten(buttons[0]!.parent?.props.style);
      expect(stack).toMatchObject({
        paddingTop: props?.railTopInset,
        gap: NAVIGATION_CONTEXTUAL_RAIL_STACK_SPACING,
        [side === 'left' ? 'paddingLeft' : 'paddingRight']: windowEdge,
      });
      for (const button of buttons) {
        expect(button).toHaveStyle({
          minHeight: NAVIGATION_CONTEXTUAL_RAIL_CONTROL_HEIGHT,
        });
      }
      expect(props?.actions).toEqual([
        expect.objectContaining({ testID: closeID, railAnchor: 'top' }),
        expect.objectContaining({ testID: saveID, railAnchor: 'top' }),
      ]);

      await fireEvent.changeText(form.getByLabelText('열량 (kcal)'), '13');
      await measurePortion({
        ...geometry,
        viewportBounds: {
          ...viewport,
          x: viewport.x + (side === 'left' ? 42 : 0),
          width: viewport.width - 42,
        },
      });
      expect(screen.queryByTestId(saveID)).toBeNull();
      expect(screen.getAllByRole('button', { name: '저장' })).toHaveLength(1);
      expect(form.getByLabelText('열량 (kcal)')).toHaveDisplayValue('13');
      await fireEvent.press(screen.getByTestId(closeID));
      expect(await meal.item()).toMatchObject(item);
    } finally {
      await meal.close();
    }
  },
);
