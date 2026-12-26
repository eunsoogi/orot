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
import { topActionCapacity } from '../../layout/floatingTopActionGeometry';
import { createNavigationGeometrySnapshot } from '../navigationGeometry';
import { resolveNavigationRootLayout } from '../navigationRootLayout';
import { compactRailActionCount } from '../useCompactChromeGeometry';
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
  [320, 0, 5],
  [390, 0, 6],
  [320, 52, 4],
  [390, 52, 5],
])(
  'a %dpt line with %dpt taken by Settings holds %d complete buttons',
  (width, settings, buttons) => {
    expect(topActionCapacity(width, settings)).toBe(buttons);
  },
);

test.each([
  [openGeometry, 'right', 5, 4],
  [leftSplitGeometry, 'left', 7, 6],
  [rotatedGeometry, 'right', 10, 10],
] as const)(
  'replays native Duo width/height and moves only contextual overflow',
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
      onPress: jest.fn(),
    }));
    expect(
      compactRailActionCount(
        layout,
        { settings: true, hasBack: false, pages },
        0,
      ),
    ).toBe(fit);
    expect(
      compactRailActionCount(
        layout,
        { settings: true, hasBack: true, pages },
        0,
      ),
    ).toBe(fitWithBack);
    expect(
      compactRailActionCount(
        layout,
        { settings: true, hasBack: true, pages },
        700,
      ),
    ).toBe(0);
  },
);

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
    return <View />;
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
