import { fireEvent, render, screen } from '@testing-library/react-native';
import { View } from 'react-native';
import {
  MeasuredFixtureProvider,
  defaultMeasuredFixtureMetrics,
} from '../../../test-support/measuredLayoutFixture';
import {
  NavigationActionBar,
  type NavigationSurface,
} from '../NavigationActionBar';
import { NavigationGeometryProvider } from '../NavigationGeometryProvider';
import { NavigationTopChrome } from '../NavigationTopChrome';
import { NavigationViewport } from '../NavigationViewport';
import { createNavigationController } from '../navigationController';
import type { NavigationGeometryPayload } from '../navigationGeometry';
import { createNavigationRootTabs } from '../rootTabs';
import { DockedKeyboardContext } from '../useDockedKeyboardPadding';
import type { NavigationRouteAction } from '../useNavigationPrimaryAction';

export const windowID = '6aad0df3-00e8-4685-91af-04f04c5b1dd2';
const railReceipt = 'febb4723-bc1a-45a1-abc8-7d08a25425fd';
export const ordinary = {
  windowBounds: { x: 0, y: 0, width: 390, height: 760 },
  safeAreaInsets: { top: 59, right: 0, bottom: 34, left: 0 },
  reservedRegionsSupported: true,
  reservedRegions: [],
  hasHinge: false,
};
const sensorID = 'navigation-window-geometry-sensor';

export function attached(
  side: 'left' | 'right',
  payload: NavigationGeometryPayload,
) {
  return {
    ...payload,
    hasHinge: true,
    windowObservationID: windowID,
    attachedRailReceipt: railReceipt,
    navigationSide: side,
    navigationWidth: 48,
    navigationFrame: {
      x: side === 'left' ? 18 : payload.windowBounds.width - 60,
      y: 140,
      width: 48,
      height: 390,
    },
  };
}

export function keyboardBelow(payload: NavigationGeometryPayload, top: number) {
  const { width, height } = payload.windowBounds;
  return { x: 0, y: top, width, height: height - top };
}

/** Drives production viewport/toolbar components with geometry-only native bridge inputs. */
export async function mountRailActions(
  withTabs = true,
  surface?: NavigationSurface,
) {
  const controller = createNavigationController<'root'>('root');
  const onAdd = jest.fn();
  const onSave = jest.fn();
  const onDelete = jest.fn();
  const onVoice = jest.fn();
  const onSelect = jest.fn();
  const onSettings = jest.fn();
  const actions: readonly NavigationRouteAction[] = [
    {
      id: 'add',
      label: 'Add',
      accessibilityLabel: 'Add',
      testID: 'fixture-add',
      onPress: onAdd,
      railAnchor: 'top',
    },
    {
      id: 'save',
      label: 'Save',
      accessibilityLabel: 'Save',
      testID: 'fixture-save',
      onPress: onSave,
      directCommit: { kind: 'save' },
    },
    {
      id: 'delete',
      label: 'Delete',
      accessibilityLabel: 'Delete',
      testID: 'fixture-delete',
      onPress: onDelete,
      destructive: true,
      railAnchor: 'bottom',
    },
    {
      id: 'voice',
      label: 'Voice',
      accessibilityLabel: 'Voice',
      testID: 'fixture-voice',
      onPress: onVoice,
      disabled: true,
      busy: true,
    },
  ];
  const renderWindow = (height: number) => (
    <MeasuredFixtureProvider>
      <NavigationGeometryProvider
        initialLocalMetrics={defaultMeasuredFixtureMetrics}
      >
        <DockedKeyboardContext.Provider value={{ visible: height > 0, height }}>
          <NavigationViewport
            childHandlesSafeArea
            compact={{
              settings: withTabs,
              pages: actions,
              hasBack: false,
              width: 390,
              renderTop: (pages, placement) => (
                <NavigationTopChrome
                  actions={pages}
                  settings={
                    withTabs
                      ? {
                          id: 'tab-settings',
                          label: 'Settings',
                          accessibilityLabel: 'Settings',
                          testID: 'fixture-settings',
                        }
                      : undefined
                  }
                  onSettings={onSettings}
                  placement={placement}
                  routeKey="diet"
                  disabled={false}
                  isCurrent={() => true}
                />
              ),
            }}
            actionBar={
              <NavigationActionBar
                controller={controller}
                pageActions={actions}
                surface={surface}
                rootTabs={
                  withTabs
                    ? createNavigationRootTabs('diet', onSelect)
                    : undefined
                }
              />
            }
          >
            <View testID="rail-test-body" />
          </NavigationViewport>
        </DockedKeyboardContext.Provider>
      </NavigationGeometryProvider>
    </MeasuredFixtureProvider>
  );
  const rendered = await render(renderWindow(0));
  return {
    report: (nativeEvent: object) =>
      fireEvent(
        screen.getByTestId(sensorID, { includeHiddenElements: true }),
        'geometryChange',
        { nativeEvent },
      ),
    measureViewport: (width: number, height: number) =>
      fireEvent(screen.getByTestId('navigation-visible-viewport'), 'layout', {
        nativeEvent: { layout: { x: 0, y: 0, width, height } },
      }),
    resizeForKeyboard: (height: number) =>
      rendered.rerender(renderWindow(height)),
    unmount: rendered.unmount,
    onAdd,
    onSave,
    onDelete,
    onVoice,
    onSettings,
  };
}
