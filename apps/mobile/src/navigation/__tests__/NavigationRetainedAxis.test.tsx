import '../../../test-support/mocks/safeArea';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { View } from 'react-native';
import {
  MeasuredFixtureProvider,
  defaultMeasuredFixtureMetrics,
} from '../../../test-support/measuredLayoutFixture';
import { NavigationActionBar } from '../NavigationActionBar';
import { NavigationGeometryProvider } from '../NavigationGeometryProvider';
import { NavigationViewport } from '../NavigationViewport';
import { createNavigationController } from '../navigationController';
import { useNavigationSnapshot } from '../useNavigationSnapshot';
import { DockedKeyboardContext } from '../useDockedKeyboardPadding';

test.each(['left', 'right'] as const)(
  'a registered %s rail retains its actions through missing receipts and rejects a replaced route',
  async side => {
    const controller = createNavigationController('home');
    controller.registerLeaveGuard(
      controller.getSnapshot().currentRoute.key,
      async () => true,
    );
    const select = jest.fn();
    const press = jest.fn();
    function Registered() {
      const route = useNavigationSnapshot(controller).currentRoute;
      return (
        <NavigationViewport
          childHandlesSafeArea
          actionBar={
            <NavigationActionBar
              controller={controller}
              routeKey={route.key}
              rootTabs={{ activeTab: 'diet', onSelect: select }}
              primaryAction={{
                accessibilityLabel: 'Add',
                label: 'Add',
                testID: 'add-meal',
                onPress: press,
              }}
            />
          }
        >
          <View />
        </NavigationViewport>
      );
    }
    await render(
      <MeasuredFixtureProvider>
        <NavigationGeometryProvider
          initialLocalMetrics={defaultMeasuredFixtureMetrics}
        >
          <DockedKeyboardContext.Provider
            value={{ visible: true, height: 324 }}
          >
            <Registered />
          </DockedKeyboardContext.Provider>
        </NavigationGeometryProvider>
      </MeasuredFixtureProvider>,
    );
    const sensor = screen.getByTestId('navigation-window-geometry-sensor', {
      includeHiddenElements: true,
    });
    const measure = (nativeEvent: object) =>
      fireEvent(sensor, 'geometryChange', { nativeEvent });
    const geometry = {
      windowBounds: { x: 0, y: 0, width: 1000, height: 600 },
      safeAreaInsets: {
        top: 34,
        right: 0,
        bottom: 16,
        left: side === 'left' ? 84 : 0,
      },
      reservedRegionsSupported: true,
      reservedRegions: [],
      navigationSide: side,
      navigationWidth: 48,
      dockedKeyboardFrame: { x: 100, y: 276, width: 800, height: 324 },
      navigationFrame: {
        x: side === 'left' ? 12 : 940,
        y: 90,
        width: 48,
        height: 440,
      },
    };
    const tab = () => screen.getByTestId('navigation-right-rail');
    const page = () => screen.getByTestId('navigation-page-action-surface');
    await measure({ ...geometry, hasHinge: true });
    const tabOwner = tab().props.railActionOwner;
    const pageOwner = page().props.railActionOwner;
    expect(tabOwner).toEqual(expect.any(String));
    expect(pageOwner).not.toEqual(tabOwner);
    expect(tab()).toHaveProp('layoutMode', side);
    expect(page()).toHaveProp('layoutMode', side);
    await fireEvent.press(screen.getByTestId('add-meal'));
    expect(press).toHaveBeenCalledTimes(1);

    const pending = { ...geometry, hingeObservationPending: true };
    await measure(pending);
    await measure({
      ...pending,
      navigationSide: undefined,
      navigationWidth: undefined,
      navigationFrame: undefined,
      attachedRailReceipt: '788359e3-eaaa-44b6-adf2-343a921ea409',
    });
    expect(tab()).toHaveProp('railActionOwner', tabOwner);
    expect(page()).toHaveProp('railActionOwner', pageOwner);
    await measure({
      ...geometry,
      hasHinge: true,
      navigationSide: undefined,
      navigationWidth: undefined,
      navigationFrame: undefined,
    });
    expect(tab()).toHaveProp('layoutMode', side);
    expect(page()).toHaveProp('railActionOwner', pageOwner);
    await fireEvent.press(screen.getByTestId('add-meal'));
    await fireEvent.press(screen.getByTestId('navigation-tab-overview'));
    expect(press).toHaveBeenCalledTimes(2);
    expect(select).toHaveBeenCalledWith('overview');

    const stale = page().props.onAction;
    const event = {
      nativeEvent: { id: 'page:primary', railActionOwner: pageOwner },
    };
    await act(() => {
      controller.push('home');
    });
    await act(() => stale(event));
    await fireEvent(page(), 'action', event);
    expect(press).toHaveBeenCalledTimes(2);
    await fireEvent.press(screen.getByTestId('add-meal'));
    expect(press).toHaveBeenCalledTimes(3);

    await measure({
      ...geometry,
      hasHinge: true,
      dockedKeyboardFrame: { x: 0, y: 276, width: 1000, height: 324 },
    });
    expect(screen.queryByTestId('navigation-page-action-surface')).toBeNull();
    await measure({ ...pending, navigationWidth: 52 });
    expect(screen.queryByTestId('navigation-right-rail')).toBeNull();
    await measure({ ...geometry, hasHinge: false });
    expect(screen.queryByTestId('navigation-right-rail')).toBeNull();

    // A detach keeps the existing side. An identical new window may retain the
    // painted side as continuity, but must prove its own keyboard clearance.
    const firstWindow = 'adab116a-d464-4219-a956-dc17347fb943';
    const nextWindow = 'aeee87d8-c5d5-4c64-9645-d072c4654154';
    await measure({
      ...geometry,
      hasHinge: true,
      windowObservationID: firstWindow,
    });
    expect(tab()).toHaveProp('layoutMode', side);
    await measure({ windowDetached: firstWindow });
    expect(tab()).toHaveProp('layoutMode', side);
    const unresolved = {
      ...pending,
      navigationSide: undefined,
      navigationWidth: undefined,
      navigationFrame: undefined,
    };
    await measure({ ...unresolved, windowObservationID: firstWindow });
    expect(tab()).toHaveProp('layoutMode', side);
    expect(page()).toHaveProp('railAvailableHeight', 600);
    await measure({ windowDetached: firstWindow });
    await measure({ ...unresolved, windowObservationID: nextWindow });
    expect(tab()).toHaveProp('layoutMode', side);
    expect(tab()).toHaveProp('railAvailableHeight', 276);
    expect(screen.queryByTestId('navigation-page-action-surface')).toBeNull();

    await measure({
      ...geometry,
      hasHinge: true,
      windowObservationID: nextWindow,
    });
    expect(tab()).toHaveProp('layoutMode', side);
    expect(page()).toHaveProp('layoutMode', side);
    await fireEvent.press(screen.getByTestId('add-meal'));
    expect(press).toHaveBeenCalledTimes(4);

    const liveOwner = page().props.railActionOwner;
    const shiftedKeyboard = { x: 120, y: 276, width: 780, height: 324 };
    const receipt = '788359e3-eaaa-44b6-adf2-343a921ea409';
    const freshSameRail = {
      ...geometry,
      hasHinge: true,
      windowObservationID: nextWindow,
      dockedKeyboardFrame: shiftedKeyboard,
      attachedRailReceipt: receipt,
    };
    // An actual settled measurement of the same left/right rail stays reachable.
    await measure(freshSameRail);
    expect(tab()).toHaveProp('layoutMode', side);
    expect(page()).toHaveProp('railActionOwner', liveOwner);

    // A subsequent pending sensor reading may preserve the mounted side even
    // while the same current docked keyboard reports a slightly different
    // lateral frame, still horizontally disjoint with both candidate rails.
    await measure({
      ...unresolved,
      windowObservationID: nextWindow,
      dockedKeyboardFrame: { ...shiftedKeyboard, x: 125, width: 775 },
    });
    expect(tab()).toHaveProp('layoutMode', side);
    expect(page()).toHaveProp('railActionOwner', liveOwner);
    await fireEvent.press(screen.getByTestId('add-meal'));
    expect(press).toHaveBeenCalledTimes(5);

    // An unknown keyboard crossing the lane during a pending reading cannot
    // inherit the prior direct controls, even within the same window.
    await measure({
      ...unresolved,
      windowObservationID: nextWindow,
      dockedKeyboardFrame: { ...shiftedKeyboard, x: 0, width: 1000 },
    });
    expect(screen.queryByTestId('navigation-right-rail')).toBeNull();
    await measure(freshSameRail);
    await measure({
      ...unresolved,
      windowObservationID: nextWindow,
      dockedKeyboardFrame: { ...shiftedKeyboard, width: 0 },
    });
    expect(screen.queryByTestId('navigation-right-rail')).toBeNull();
    await measure(freshSameRail);
    await measure({
      ...unresolved,
      windowObservationID: firstWindow,
      dockedKeyboardFrame: { ...shiftedKeyboard, x: 125, width: 775 },
    });
    expect(screen.queryByTestId('navigation-right-rail')).toBeNull();
  },
);
