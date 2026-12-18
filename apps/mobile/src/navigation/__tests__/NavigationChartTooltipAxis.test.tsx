import '../../../test-support/mocks/safeArea';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { NavigationContext } from '@react-navigation/native';
import type { ContextType } from 'react';
import { AppState, Dimensions, StyleSheet } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { mockMeasureInWindow } from '../../../test-support/measureInWindow';
import { NavigationActionBar } from '../NavigationActionBar';
import { NavigationGeometryProvider } from '../NavigationGeometryProvider';
import { NavigationViewport } from '../NavigationViewport';
import { createNavigationController } from '../navigationController';
import { DockedKeyboardContext } from '../useDockedKeyboardPadding';
import {
  chartWindowBounds as bounds,
  PaintedChart,
} from '../testSupport/navigationChartRailFixture';

const insets = { top: 0, left: 0, right: 0, bottom: 0 };
const windowID = '749a5822-ba39-4dc6-8146-cb760d2762ac';
const other = 'e7f66be3-ff08-48a1-8d66-87955e3d69d5';
const windowSample = {
  hasHinge: true,
  windowObservationID: windowID,
  attachedRailReceipt: 'ab6892c0-da19-4025-ace3-8742e854c82a',
  windowBounds: bounds,
  safeAreaInsets: { ...insets, top: 34, bottom: 16 },
  reservedRegionsSupported: true,
  reservedRegions: [],
  navigationSide: 'right',
  navigationWidth: 48,
  navigationFrame: { x: 940, y: 90, width: 48, height: 440 },
  dockedKeyboardFrame: { x: 100, y: 276, width: 800, height: 324 },
};
const pending = {
  ...windowSample,
  hingeObservationPending: true,
  hasHinge: undefined,
  attachedRailReceipt: undefined,
  navigationWidth: undefined,
  navigationSide: undefined,
  navigationFrame: undefined,
};
const cases: {
  label: string;
  initial?: object;
  retains?: true;
  reading?: object;
  blurs?: true;
}[] = [
  { label: 'a fresh equal measurement', retains: true, reading: windowSample },
  { label: 'a same-window pending sample', retains: true, reading: pending },
  {
    label:
      'a settled same-window keyboard moving laterally while clear of chart and rail',
    retains: true,
    reading: {
      ...windowSample,
      dockedKeyboardFrame: { x: 120, y: 276, width: 780, height: 324 },
    },
  },
  {
    label:
      'an unresolved same-window keyboard moving laterally while clear of chart and rail',
    retains: true,
    reading: {
      ...pending,
      dockedKeyboardFrame: { x: 120, y: 276, width: 780, height: 324 },
    },
  },
  {
    label: 'a lateral same-window keyboard entering the selected plot',
    initial: {
      ...windowSample,
      dockedKeyboardFrame: { x: 100, y: 160, width: 500, height: 440 },
    },
    reading: {
      ...windowSample,
      dockedKeyboardFrame: { x: 100, y: 160, width: 800, height: 440 },
    },
  },
  { label: 'a wider rail', reading: { ...windowSample, navigationWidth: 64 } },
  { label: 'an actual window detach', reading: { windowDetached: windowID } },
  {
    label: 'a different window with equal bounds',
    reading: { ...windowSample, windowObservationID: other },
  },
  {
    label: 'a different rail in the pending sample',
    reading: { ...pending, attachedRailReceipt: other },
  },
  {
    label: 'the opposite side',
    reading: {
      ...windowSample,
      navigationSide: 'left',
      navigationFrame: { ...windowSample.navigationFrame, x: 12 },
    },
  },
  {
    label: 'an ordinary bottom layout',
    reading: {
      ...windowSample,
      hasHinge: false,
      navigationSide: 'bottom',
      navigationWidth: undefined,
      navigationFrame: { x: 0, y: 545, width: 1000, height: 50 },
    },
  },
  {
    label: 'a newly occluded pane',
    reading: {
      ...windowSample,
      reservedRegions: [
        {
          id: 'occupied',
          kind: 'occlusion',
          frame: { x: 850, y: 34, width: 50, height: 400 },
          margins: insets,
          isActive: true,
        },
      ],
    },
  },
  { label: 'a route blur', blurs: true },
];
const hidden = { includeHiddenElements: true };

test.each(cases)(
  'respects chart callout ownership across $label',
  async control => {
    const controller = createNavigationController('home');
    const routeKey = controller.getSnapshot().currentRoute.key;
    const press = jest.fn(),
      blur = new Set<() => void>();
    const nav = {
      isFocused: () => true,
      addListener: (event: string, listener: () => void) => {
        if (event === 'blur') blur.add(listener);
        return () => blur.delete(listener);
      },
    } as unknown as NonNullable<ContextType<typeof NavigationContext>>;
    const oldDimensions = {
      window: Dimensions.get('window'),
      screen: Dimensions.get('screen'),
    };
    const oldAppState = AppState.currentState;
    const newDimensions = {
      width: bounds.width,
      height: bounds.height,
      scale: 3,
      fontScale: 1,
    };
    AppState.currentState = 'active';
    await act(() =>
      Dimensions.set({ window: newDimensions, screen: newDimensions }),
    );
    mockMeasureInWindow(function (
      this: { props: { testID?: string } },
      callback,
    ) {
      if (this.props.testID === 'chart-host')
        callback(0, 0, bounds.width, bounds.height);
      if (this.props.testID === 'chart-plot-anchor')
        callback(690, 140, 160, 112);
    });
    const callout = () => screen.queryByTestId('chart-plot-tooltip', hidden);
    const pane = () =>
      screen.getByTestId('chart-pane').props.accessibilityLabel;
    const button = () => screen.getByTestId('navigation-page-action-surface');
    try {
      await render(
        <SafeAreaProvider>
          <NavigationContext.Provider value={nav}>
            <NavigationGeometryProvider>
              <DockedKeyboardContext.Provider
                value={{ visible: true, height: 324 }}
              >
                <NavigationViewport
                  childHandlesSafeArea
                  actionBar={
                    <NavigationActionBar
                      controller={controller}
                      routeKey={routeKey}
                      rootTabs={{ activeTab: 'diet', onSelect: jest.fn() }}
                      primaryAction={{
                        accessibilityLabel: 'Synthetic action',
                        label: 'Synthetic action',
                        testID: 'chart-panel-action',
                        onPress: press,
                      }}
                    />
                  }
                >
                  <PaintedChart />
                </NavigationViewport>
              </DockedKeyboardContext.Provider>
            </NavigationGeometryProvider>
          </NavigationContext.Provider>
        </SafeAreaProvider>,
      );
      const sensor = screen.getByTestId(
        'navigation-window-geometry-sensor',
        hidden,
      );
      const measure = (nativeEvent: object) =>
        fireEvent(sensor, 'geometryChange', { nativeEvent });
      await measure(control.initial ?? windowSample);
      const currentPane = pane(),
        before = button().props.railActionOwner;
      expect(JSON.parse(currentPane).pane).toBeTruthy();
      expect(button()).toHaveProp('layoutMode', 'right');
      expect(before).toEqual(expect.any(String));
      await fireEvent.press(screen.getByTestId('chart-panel-action'));
      await fireEvent.press(screen.getByTestId('chart-range-bucket', hidden));
      const shown = screen.getByTestId('chart-plot-tooltip', hidden);
      await fireEvent(shown, 'layout', {
        nativeEvent: { layout: { width: 240, height: 40 } },
      });
      const style = StyleSheet.flatten(shown.props.style);
      expect(style.opacity).toBe(1);
      expect(style.left + style.width).toBeLessThanOrEqual(920);
      if (control.blurs) {
        expect(blur.size).toBeGreaterThan(0);
        await act(() => {
          blur.forEach(listener => listener());
        });
      } else if (control.reading) await measure({ ...control.reading });
      if (control.retains) {
        expect(pane()).toBe(currentPane);
        expect(button()).toHaveProp('railActionOwner', before);
        await fireEvent.press(screen.getByTestId('chart-panel-action'));
        expect(press).toHaveBeenCalledTimes(2);
        expect(callout()).toBe(shown);
        expect(StyleSheet.flatten(callout()?.props.style)).toEqual(style);
      } else {
        expect(callout()).toBeNull();
        await measure(windowSample);
        expect(callout()).toBeNull();
        expect(press).toHaveBeenCalledTimes(1);
      }
    } finally {
      AppState.currentState = oldAppState;
      jest.restoreAllMocks();
      await act(() => Dimensions.set(oldDimensions));
    }
  },
);
