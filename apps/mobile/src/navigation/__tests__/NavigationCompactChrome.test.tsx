import {
  RegisteredActionHeading,
  reportRegisteredActionHeading,
} from '../testSupport/registeredActionHeading';
import { navigationRailPresentation } from '../navigationRailPresentation';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react-native';
import { useState } from 'react';
import { Alert, View } from 'react-native';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';
import { createNavigationController } from '../navigationController';
import { createNavigationRootTabs } from '../rootTabs';
import { NavigationRouteAdapter } from '../NavigationRouteAdapter';
import { NavigationGlassFallbackSurface } from '../NavigationGlassFallbackSurface';
import { navigationTopChromePlan } from '../NavigationTopChrome';
import { createNavigationGeometrySnapshot } from '../navigationGeometry';
import { resolveNavigationRootLayout } from '../navigationRootLayout';
import { compactTopExtra } from '../useCompactChromeGeometry';
import {
  openGeometry,
  rotatedGeometry,
} from '../testSupport/navigationOpenGeometry';
import { leftSplitGeometry } from '../testSupport/navigationSplitGeometry';
import { useNavigationRouteActions } from '../useNavigationRouteActions';
import { useNavigationLeaveStateRegistration } from '../useNavigationLeaveStateRegistration';

jest.mock('react-native-safe-area-context', () =>
  require('../../../test-support/safeAreaMock').fixedSafeAreaMock(0),
);

test.each([
  [320, 6],
  [390, 7],
  [469, 8],
])(
  'packs complete 44pt controls into a %dpt measured strip',
  (width, columns) => {
    const plan = navigationTopChromePlan(width, columns + 1, true);
    expect(plan.columns).toBe(columns);
    expect(plan.height).toBeGreaterThanOrEqual(88);
    expect(plan.height).toBeLessThan(132);
  },
);

test.each([
  [openGeometry, 'right', 5, 4],
  [leftSplitGeometry, 'left', 7, 6],
  [rotatedGeometry, 'right', 10, 10],
] as const)(
  'replays native Duo width/height and measures contextual capacity independently of ownership',
  (payload, side, fit, fitWithBack) => {
    const geometry = createNavigationGeometrySnapshot(payload);
    expect(geometry).not.toBeNull();
    const layout = resolveNavigationRootLayout(geometry, true);
    expect(layout.placement).toBe('right');
    if (layout.placement !== 'right') throw new Error('Expected rail');
    expect(layout.railSide ?? 'right').toBe(side);
    const pages = Array.from({ length: 10 }, (_, n) => ({
      id: String(n),
      label: String(n),
      accessibilityLabel: String(n),
      testID: String(n),
      railAnchor: 'default' as const,
      onPress: jest.fn(),
    }));
    const count = (back: boolean, keyboardHeight: number) => {
      const rail = navigationRailPresentation(
        layout,
        keyboardHeight,
        true,
        Number(back),
        pages.length,
        back,
        pages,
        true,
      );
      return rail.rightLayout
        ? Math.min(pages.length, rail.pageDock.capacity)
        : 0;
    };
    expect(count(false, 0)).toBe(fit);
    expect(count(true, 0)).toBe(fitWithBack);
    expect(count(true, 700)).toBe(0);
  },
);

test('a real active upper occlusion moves the whole packed strip below it; inactive camera does not', () => {
  const lane = { x: 0, y: 0, width: 867, height: 635 };
  const stock = createNavigationGeometrySnapshot(openGeometry)!;
  expect(compactTopExtra(lane, 60, stock)).toBe(0);
  const activeCamera = createNavigationGeometrySnapshot({
    ...openGeometry,
    reservedRegions: openGeometry.reservedRegions.map((region, index) =>
      index === 1 ? { ...region, isActive: true } : region,
    ),
  })!;
  expect(compactTopExtra(lane, 60, activeCamera)).toBe(58);
});

test('iPhone root keeps one gear, detail puts real actions at the top and Escape obeys leave guard', async () => {
  const controller = createNavigationController<'root' | 'detail'>('root');
  const press = jest.fn();
  const remove = jest.fn();
  const confirm = jest
    .spyOn(Alert, 'alert')
    .mockImplementation(() => undefined);
  function Route({ root }: { readonly root: boolean }) {
    useNavigationLeaveStateRegistration({
      canLeave: true,
      hasUnsavedChanges: !root,
      isRecording: false,
      hasOngoingOperation: false,
      revision: 0,
      inputRevision: 0,
    });
    useNavigationRouteActions(
      root
        ? []
        : [
            {
              id: 'save',
              label: '저장',
              accessibilityLabel: '저장',
              testID: 'fixture-save',
              onPress: press,
              systemImageName: 'checkmark',
            },
            {
              id: 'delete',
              label: '삭제',
              accessibilityLabel: '삭제',
              testID: 'fixture-delete',
              onPress: remove,
              emphasis: 'primary',
              destructive: true,
              systemImageName: 'trash',
            },
          ],
    );
    return root ? <View /> : <RegisteredActionHeading />;
  }
  function Harness() {
    const [tab, select] = useState<'overview' | 'settings'>('overview');
    return (
      <NavigationRouteAdapter
        compactChrome
        controller={controller}
        surface={NavigationGlassFallbackSurface}
        rootTabs={route =>
          route.name === 'root'
            ? createNavigationRootTabs(tab, next => {
                if (next === 'settings' || next === 'overview') select(next);
              })
            : undefined
        }
      >
        {({ route }) => <Route root={route.name === 'root'} />}
      </NavigationRouteAdapter>
    );
  }
  await render(
    <SafeAreaInsetsContext.Provider
      value={{ top: 59, left: 0, right: 0, bottom: 34 }}
    >
      <Harness />
    </SafeAreaInsetsContext.Provider>,
  );
  expect(await screen.findByTestId('navigation-tab-settings')).toBeTruthy();
  expect(
    screen.getByTestId('navigation-floating-settings').parent?.parent,
  ).toHaveStyle({
    top: 59,
    left: 0,
    right: 0,
  });
  const settings = within(
    screen.getByTestId('navigation-floating-settings'),
  ).getByTestId('navigation-tab-settings');
  const settingsScale = settings.props.visualScale;
  await fireEvent.press(settings);
  await waitFor(() =>
    expect(settings.props.accessibilityState.selected).toBe(true),
  );
  await act(async () => {
    controller.push('detail');
  });
  const activeSensor = screen
    .getAllByTestId('navigation-window-geometry-sensor', {
      includeHiddenElements: true,
    })
    .at(-1);
  if (!activeSensor) throw Error('Expected active detail geometry sensor');
  const geometryEvent = (nativeEvent: object) =>
    fireEvent(activeSensor, 'geometryChange', { nativeEvent });
  await geometryEvent({
    windowBounds: { x: 0, y: 0, width: 390, height: 760 },
    safeAreaInsets: { top: 59, left: 0, right: 0, bottom: 34 },
    reservedRegionsSupported: true,
    reservedRegions: [],
    hingeObservationPending: true,
  });
  expect(screen.queryByTestId('navigation-top-chrome')).toBeNull();
  expect(screen.getByTestId('navigation-back')).toBeVisible();
  await fireEvent(activeSensor, 'geometryChange', {
    nativeEvent: {
      windowBounds: { x: 0, y: 0, width: 390, height: 760 },
      safeAreaInsets: { top: 59, left: 0, right: 0, bottom: 34 },
      reservedRegionsSupported: true,
      reservedRegions: [],
      hasHinge: false,
    },
  });
  await reportRegisteredActionHeading(390, 760);
  const top = await screen.findByTestId('navigation-top-chrome');
  const save = within(top).getByTestId('fixture-save');
  const deletion = within(top).getByTestId('fixture-delete');
  expect(save.props.navigationAction).toMatchObject({
    primary: true,
    destructive: false,
  });
  expect(deletion.props.navigationAction).toMatchObject({
    primary: false,
    destructive: true,
  });
  expect(save.props.visualScale).toBe(settingsScale);
  expect(deletion.props.visualScale).toBe(settingsScale);
  await fireEvent.press(save);
  expect(press).toHaveBeenCalledTimes(1);
  expect(remove).not.toHaveBeenCalled();
  expect(within(top).queryByTestId('navigation-back')).toBeNull();
  expect(screen.queryByTestId('navigation-back')).toBeNull();
  expect(screen.queryByTestId('navigation-tab-settings')).toBeNull();
  const routeKey = controller.getSnapshot().currentRoute.key;
  await fireEvent(
    screen.getByTestId('navigation-route-scene-' + routeKey),
    'accessibilityEscape',
  );
  await waitFor(() => expect(confirm).toHaveBeenCalledTimes(1));
  await act(async () => {
    confirm.mock.calls[0]?.[2]?.[0]?.onPress?.();
  });
  confirm.mockRestore();
  expect(controller.getSnapshot().currentRoute.name).toBe('detail');
});
