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
import { createNavigationRootTabs } from '../rootTabs';
import { attached, ordinary } from '../testSupport/physicalRailHarness';

test.each(['left', 'right'] as const)(
  'only the current %s rail presentation can dispatch after the same window loses and regains its rail',
  async side => {
    const select = jest.fn();
    const controller = createNavigationController<'root'>('root');
    controller.registerLeaveGuard(
      controller.getSnapshot().currentRoute.key,
      async () => true,
    );
    const tabs = createNavigationRootTabs('diet', select);
    await render(
      <MeasuredFixtureProvider>
        <NavigationGeometryProvider
          initialLocalMetrics={defaultMeasuredFixtureMetrics}
        >
          <NavigationViewport
            childHandlesSafeArea
            actionBar={
              <NavigationActionBar controller={controller} rootTabs={tabs} />
            }
          >
            <View testID="fixed-body" />
          </NavigationViewport>
        </NavigationGeometryProvider>
      </MeasuredFixtureProvider>,
    );
    const sensor = screen.getByTestId('navigation-window-geometry-sensor', {
      includeHiddenElements: true,
    });
    const report = (nativeEvent: object) =>
      fireEvent(sensor, 'geometryChange', { nativeEvent });
    const full = attached(side, {
      ...ordinary,
      windowBounds: { ...ordinary.windowBounds, width: 880 },
      safeAreaInsets: {
        ...ordinary.safeAreaInsets,
        left: side === 'left' ? 84 : 0,
      },
    });
    await report(full);
    const rail = () => screen.getByTestId('navigation-right-rail');
    expect(rail()).toHaveProp('layoutMode', side);
    const original = rail();
    const overview = original.props.actions.find(
      (action: { testID?: string }) =>
        action.testID === 'navigation-tab-overview',
    );
    expect(overview).toBeDefined();
    const stale = {
      id: overview.id,
      railActionOwner: original.props.railActionOwner,
    };
    expect(stale.railActionOwner).toEqual(expect.any(String));
    await report({
      ...full,
      attachedRailReceipt: 'c71dfb72-8197-4f03-bafe-bc4dcf34b47d',
    });
    expect(rail()).toHaveProp('railActionOwner', stale.railActionOwner);
    const withoutRail = {
      ...full,
      hasHinge: false,
      navigationSide: 'bottom',
      navigationFrame: undefined,
      attachedRailReceipt: undefined,
    };
    const observe = sensor.props.onGeometryChange;
    await act(() => {
      observe({ nativeEvent: withoutRail });
      observe({ nativeEvent: full });
    });
    expect(rail()).toBe(original);
    expect(rail()).toHaveProp('railActionOwner', stale.railActionOwner);

    await report(withoutRail);
    const compact = screen.getByTestId('navigation-bar-native-surface');
    expect(compact).toBe(original);
    expect(compact.props.railActionOwner).toBeUndefined();
    await fireEvent(compact, 'action', { nativeEvent: stale });
    expect(select).not.toHaveBeenCalled();

    await report(full);
    expect(rail()).toBe(original);
    await fireEvent(rail(), 'action', { nativeEvent: stale });
    expect(select).not.toHaveBeenCalled();
    await fireEvent(rail(), 'action', {
      nativeEvent: { ...stale, railActionOwner: rail().props.railActionOwner },
    });
    expect(select).toHaveBeenCalledTimes(1);
    expect(select).toHaveBeenCalledWith('overview');
    expect(screen.getByTestId('fixed-body')).toBeVisible();
  },
);
