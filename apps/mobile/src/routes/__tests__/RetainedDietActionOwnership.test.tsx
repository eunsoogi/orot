import '../../../test-support/mocks/safeArea';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { NavigationGlassFallbackSurface } from '../../navigation/NavigationGlassFallbackSurface';
import { NavigationRouteAdapter } from '../../navigation/NavigationRouteAdapter';
import { createNavigationController } from '../../navigation/navigationController';
import { createNavigationRootTabs } from '../../navigation/rootTabs';
import { openGeometry } from '../../navigation/testSupport/navigationOpenGeometry';
import { createHarness } from '../testSupport/retainedDietRootFixture';

jest.mock('../AppConversationScene', () => ({ isAppAiRoute: () => false }));
jest.mock('../../storage/nativeProtectedData');
jest.mock('../../diet/mealPhotoNative', () => ({
  ...jest.requireActual('../../diet/mealPhotoNative'),
  mealPhotoNative: jest.fn(),
}));

const actionIds = ['diet-add', 'diet-export-select'];

test.each([false, true])(
  'settled retained Diet bootstrap keeps one owner when first geometry identifies Duo=%s',
  async hasHinge => {
    const f = await createHarness();
    const controller = createNavigationController('main');
    const tabs = createNavigationRootTabs('diet', jest.fn());
    const view = await render(
      <NavigationRouteAdapter
        controller={controller}
        compactChrome
        surface={NavigationGlassFallbackSurface}
        rootTabs={() => tabs}
      >
        {() => f.root('diet')}
      </NavigationRouteAdapter>,
    );
    const floating = () =>
      screen.queryByTestId('navigation-route-floating-header');
    const once = () => {
      actionIds.forEach(id =>
        expect(screen.getAllByTestId(id)).toHaveLength(1),
      );
    };
    try {
      await screen.findByTestId('diet-meal-card-meal-' + f.photo.id);
      expect(floating()).toBeNull();
      expect(screen.queryByTestId('navigation-top-chrome')).toBeNull();
      once();
      await fireEvent(
        screen.getByTestId('navigation-window-geometry-sensor', {
          includeHiddenElements: true,
        }),
        'geometryChange',
        {
          nativeEvent: hasHinge
            ? {
                ...openGeometry,
                hasHinge: true,
                navigationSide: 'right',
                navigationFrame: { x: 885, y: 0, width: 48, height: 669 },
              }
            : {
                hasHinge: false,
                windowBounds: { x: 0, y: 0, width: 390, height: 768 },
                safeAreaInsets: { top: 59, right: 0, bottom: 34, left: 0 },
                reservedRegionsSupported: true,
                reservedRegions: [],
              },
        },
      );
      if (hasHinge) {
        expect(floating()).toBeNull();
        expect(screen.queryByTestId('navigation-top-chrome')).toBeNull();
        expect(screen.getByTestId('navigation-right-rail')).toBeVisible();
      } else {
        expect(floating()).toBeVisible();
      }
      once();
      expect(f.days).toHaveBeenCalledTimes(1);
    } finally {
      await view.unmount();
      f.close();
    }
  },
);
