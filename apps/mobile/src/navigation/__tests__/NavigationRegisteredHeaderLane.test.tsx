import '../../../test-support/mocks/safeArea';
import {
  act,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react-native';
import { Pressable, StyleSheet, View, type HostInstance } from 'react-native';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';
import { PageHeading } from '../../layout/PageHeading';
import { useMealDetailSidebar } from '../../diet/useDietDuoSidebar';
import { RouteLoadError } from '../../routes/RouteLoadError';
import { NavigationGlassFallbackSurface } from '../NavigationGlassFallbackSurface';
import { NavigationRouteAdapter } from '../NavigationRouteAdapter';
import { NavigationRouteScrollView } from '../NavigationRouteScrollView';
import { useNavigationRegisteredRouteHeading } from '../NavigationRegisteredRouteHeading';
import { createNavigationController } from '../navigationController';

const frame = { x: 0, y: 0, width: 390, height: 768 };
const safe = { top: 59, right: 0, bottom: 34, left: 0 };
const band = { x: 0, y: 0, width: 390, height: 90 };
const restoreTitle = { x: 20, y: 24, width: 140, height: 42 };
type Measure = (
  ancestor: HostInstance,
  callback: (x: number, y: number, width: number, height: number) => void,
) => void;

function SavedMealActions({
  enabled,
  onShare,
  onDelete,
  onBody,
}: {
  enabled: boolean;
  onShare: () => void;
  onDelete: () => void;
  onBody: () => void;
}) {
  useMealDetailSidebar({
    editable: enabled,
    disabled: false,
    deleting: false,
    onDelete,
    exportRail: { photos: 1, disabled: false, busy: false, onExport: onShare },
  });
  const title = (
    <PageHeading testID="existing-detail-heading">합성 식사 상세</PageHeading>
  );
  const hosted = useNavigationRegisteredRouteHeading(title, { gap: 24 });
  return (
    <View testID="existing-detail-body">
      {hosted ? null : title}
      <Pressable
        accessibilityRole="button"
        onPress={onBody}
        testID="existing-detail-body-button"
      />
    </View>
  );
}

async function layout(hasHinge: boolean, height = frame.height) {
  const windowBounds = { ...frame, height };
  await fireEvent(
    screen.getByTestId('navigation-window-geometry-sensor', {
      includeHiddenElements: true,
    }),
    'geometryChange',
    {
      nativeEvent: {
        hasHinge,
        windowBounds,
        safeAreaInsets: safe,
        reservedRegionsSupported: true,
        reservedRegions: [],
        navigationSide: 'bottom',
      },
    },
  );
  await fireEvent(screen.getByTestId('navigation-visible-viewport'), 'layout', {
    nativeEvent: { layout: windowBounds },
  });
}
async function admitTitle(title = restoreTitle) {
  await fireEvent(
    screen.getByTestId('navigation-registered-heading-band'),
    'layout',
    { nativeEvent: { layout: band } },
  );
  await fireEvent(
    screen.getByTestId('navigation-registered-heading-title'),
    'layout',
    { nativeEvent: { layout: title } },
  );
}

const region = () => screen.getByTestId('navigation-content-region');
const bodyFrame = () => StyleSheet.flatten(region().props.style);

test.each([false, true])(
  'Share/Delete float in the existing heading while the body uses its original viewport: Duo=%s',
  async hasHinge => {
    const native = View as unknown as { prototype: { measureLayout: Measure } };
    const measure = jest
      .spyOn(native.prototype, 'measureLayout')
      .mockImplementation((_host, receive) =>
        receive(band.x, band.y, band.width, band.height),
      );
    const controller = createNavigationController<'meal' | 'other'>('meal');
    const share = jest.fn();
    const remove = jest.fn();
    const body = jest.fn();
    const routed = (enabled: boolean) => (
      <SafeAreaInsetsContext.Provider value={safe}>
        <NavigationRouteAdapter
          controller={controller}
          compactChrome
          surface={NavigationGlassFallbackSurface}
        >
          {({ route }) =>
            route.name === 'meal' ? (
              <NavigationRouteScrollView testID="meal-scroll">
                <SavedMealActions
                  enabled={enabled}
                  onShare={share}
                  onDelete={remove}
                  onBody={body}
                />
              </NavigationRouteScrollView>
            ) : (
              <View testID="unrelated-route" />
            )
          }
        </NavigationRouteAdapter>
      </SafeAreaInsetsContext.Provider>
    );
    const view = await render(routed(false));
    try {
      await layout(hasHinge);
      await admitTitle();
      expect(measure).toHaveBeenCalled();
      const before = bodyFrame();
      await view.rerender(routed(true));
      const hosted = screen.getByTestId('navigation-hosted-route-actions');
      expect(hosted).toHaveStyle({
        position: 'absolute',
        width: 96,
      });
      expect(bodyFrame()).toEqual(before);
      expect(screen.getAllByTestId('existing-detail-heading')).toHaveLength(1);
      for (const testID of ['diet-meal-export', 'diet-meal-delete']) {
        expect(screen.getAllByTestId(testID)).toHaveLength(1);
        expect(within(hosted).getByTestId(testID)).toHaveStyle({
          width: 44,
          height: 44,
        });
        await fireEvent.press(within(hosted).getByTestId(testID));
      }
      expect(share).toHaveBeenCalledTimes(1);
      expect(remove).toHaveBeenCalledTimes(1);
      await fireEvent.scroll(screen.getByTestId('meal-scroll'), {
        nativeEvent: { contentOffset: { x: 0, y: 220 } },
      });
      expect(bodyFrame()).toEqual(before);
      expect(
        screen.getByTestId('navigation-hosted-route-actions'),
      ).toBeVisible();
      await fireEvent.press(
        within(region()).getByTestId('existing-detail-body-button'),
      );
      expect(body).toHaveBeenCalledTimes(1);
      await act(() => {
        controller.push('other');
      });
      expect(
        screen.queryByTestId('navigation-hosted-route-actions'),
      ).toBeNull();
      expect(screen.queryByTestId('diet-meal-export')).toBeNull();
      expect(screen.getByTestId('unrelated-route')).toBeVisible();
    } finally {
      measure.mockRestore();
      await view.unmount();
    }
  },
);

test('a real Retry keeps the accessible compact fallback when its heading has no safe width', async () => {
  const native = View as unknown as { prototype: { measureLayout: Measure } };
  const measure = jest
    .spyOn(native.prototype, 'measureLayout')
    .mockImplementation((_host, receive) =>
      receive(band.x, band.y, band.width, band.height),
    );
  const retry = jest.fn();
  const controller = createNavigationController('feature');
  const view = await render(
    <SafeAreaInsetsContext.Provider value={safe}>
      <NavigationRouteAdapter
        controller={controller}
        compactChrome
        surface={NavigationGlassFallbackSurface}
      >
        {() => (
          <RouteLoadError
            title="잠긴 화면"
            message="다시 불러올 수 있어요."
            onRetry={retry}
          />
        )}
      </NavigationRouteAdapter>
    </SafeAreaInsetsContext.Provider>,
  );
  try {
    await layout(false);
    await admitTitle();
    expect(screen.getByTestId('navigation-hosted-route-actions')).toBeVisible();
    const original = bodyFrame();
    expect(original.overflow).toBeUndefined();
    await admitTitle({ ...restoreTitle, width: 350 });
    expect(screen.queryByTestId('navigation-hosted-route-actions')).toBeNull();
    expect(bodyFrame()).toEqual(original);
    expect(screen.getAllByTestId('route-load-retry')).toHaveLength(1);
    await fireEvent.press(screen.getByTestId('route-load-retry'));
    expect(retry).toHaveBeenCalledTimes(1);
  } finally {
    measure.mockRestore();
    await view.unmount();
  }
});
