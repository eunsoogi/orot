import { fireEvent, render, screen } from '@testing-library/react-native';
import { View } from 'react-native';
import {
  NavigationActionBar,
  type NavigationSurfaceProps,
} from '../NavigationActionBar';
import { NavigationGeometryProvider } from '../NavigationGeometryProvider';
import { NavigationViewport } from '../NavigationViewport';
import { createNavigationController } from '../navigationController';

function Surface({
  actions,
  dispatchRailAuthority,
  onAction,
  testID,
  layoutMode,
}: NavigationSurfaceProps) {
  return (
    <View
      testID={testID}
      accessibilityHint={[layoutMode, dispatchRailAuthority].join(':')}
      accessibilityLabel={actions?.map(action => action.disabled).join(',')}
      onTouchEnd={() =>
        onAction?.({ nativeEvent: { id: actions?.[0]?.id ?? '' } } as never)
      }
    />
  );
}

test.each(['left', 'right'] as const)(
  'retains the registered %s rail once, without permitting navigation or page dispatch',
  async side => {
    const onSelect = jest.fn();
    const onPress = jest.fn();
    await render(
      <NavigationGeometryProvider>
        <NavigationViewport
          childHandlesSafeArea
          actionBar={
            <NavigationActionBar
              controller={createNavigationController('home')}
              rootTabs={{ activeTab: 'diet', onSelect }}
              primaryAction={{
                accessibilityLabel: 'Add',
                label: 'Add',
                testID: 'add-meal',
                onPress,
              }}
              surface={Surface}
            />
          }
        >
          <View />
        </NavigationViewport>
      </NavigationGeometryProvider>,
    );
    const sensor = screen.getByTestId('navigation-window-geometry-sensor', {
      includeHiddenElements: true,
    });
    const measure = (nativeEvent: object) =>
      fireEvent(sensor, 'geometryChange', { nativeEvent });
    const geometry = {
      windowBounds: { x: 0, y: 0, width: 1000, height: 760 },
      safeAreaInsets: {
        top: 34,
        right: 0,
        bottom: 16,
        left: side === 'left' ? 84 : 0,
      },
      reservedRegionsSupported: true,
      reservedRegions: [],
      navigationSide: side,
      navigationFrame: {
        x: side === 'left' ? 12 : 940,
        y: 90,
        width: 48,
        height: 620,
      },
      attachedRailReceipt: '788359e3-eaaa-44b6-adf2-343a921ea408',
    };
    const tab = () => screen.getByTestId('navigation-right-rail');
    const page = () => screen.getByTestId('navigation-page-action-surface');
    await measure({
      ...geometry,
      hasHinge: true,
      attachedRailReceipt: undefined,
    });
    expect(tab().props.accessibilityHint).toBe(side + ':inert:unproven');
    expect(page().props.accessibilityHint).toBe(side + ':inert:unproven');
    await fireEvent(tab(), 'touchEnd');
    await fireEvent(page(), 'touchEnd');
    expect(onSelect).not.toHaveBeenCalled();
    expect(onPress).not.toHaveBeenCalled();
    await measure({ ...geometry, hasHinge: true });
    expect(tab().props.accessibilityHint).toBe(
      side + ':788359e3-eaaa-44b6-adf2-343a921ea408',
    );
    await measure({ ...geometry, hingeObservationPending: true });
    expect(tab().props.accessibilityHint).toBe(
      side + ':inert:788359e3-eaaa-44b6-adf2-343a921ea408',
    );
    expect(page().props.accessibilityHint).toBe(
      side + ':inert:788359e3-eaaa-44b6-adf2-343a921ea408',
    );
    await fireEvent(tab(), 'touchEnd');
    await fireEvent(page(), 'touchEnd');
    expect(onPress).not.toHaveBeenCalled();
    expect(onSelect).not.toHaveBeenCalled();
    expect(tab().props.accessibilityLabel).not.toContain('false');
    await measure({
      ...geometry,
      attachedRailReceipt: '788359e3-eaaa-44b6-adf2-343a921ea409',
      hingeObservationPending: true,
    });
    expect(screen.queryByTestId('navigation-right-rail')).toBeNull();
    await measure({ ...geometry, hasHinge: false });
    expect(screen.queryByTestId('navigation-right-rail')).toBeNull();
  },
);
