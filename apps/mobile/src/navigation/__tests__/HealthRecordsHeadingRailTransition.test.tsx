import '../../../test-support/mocks/safeArea';
import {
  act,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react-native';
import {
  ActionSheetIOS,
  Dimensions,
  StyleSheet,
  View,
  type HostInstance,
} from 'react-native';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';
import { loadEmptyHealthRecordsMedicationData } from '../../healthkit/healthRecordsMedicationLibrary';
import { HealthRecordsRoute } from '../../routes/HealthRecordsRoute';
import type { AppNavigationRoute } from '../../routes/appNavigationRoute';
import { NavigationRouteAdapter } from '../NavigationRouteAdapter';
import { appContentLayoutOwner } from '../appContentLayoutPolicy';
import { createNavigationController } from '../navigationController';
import {
  emitKeyboard,
  installKeyboardReturnHarness,
  keyboardEvent,
} from '../testSupport/keyboardReturnHarness';
import { openGeometry } from '../testSupport/navigationOpenGeometry';
import {
  attached,
  keyboardBelow,
  ordinary,
  windowID,
} from '../testSupport/physicalRailHarness';

const importID = 'health-records-open-health-import';
const escapeID = 'navigation-unfit-rail-escape';
const hostedID = 'navigation-hosted-route-actions';
const toolbarMore = 'navigation-page-action-overflow';
type LayoutMeasurement = (
  host: HostInstance,
  receive: (x: number, y: number, width: number, height: number) => void,
) => void;

async function changeGeometry(nativeEvent: object) {
  await fireEvent(
    screen.getByTestId('navigation-window-geometry-sensor', {
      includeHiddenElements: true,
    }),
    'geometryChange',
    { nativeEvent },
  );
}

test('the reachable Health Records screen has one current owner across a short rail, an impossible fit, and a new ordinary window', async () => {
  installKeyboardReturnHarness();
  const report = View as unknown as {
    prototype: { measureLayout: LayoutMeasurement };
  };
  const measure = jest
    .spyOn(report.prototype, 'measureLayout')
    .mockImplementation((_host, receive) =>
      receive(0, 0, ordinary.windowBounds.width, 82),
    );
  const sheet = jest
    .spyOn(ActionSheetIOS, 'showActionSheetWithOptions')
    .mockImplementation(() => {});
  const dismiss = jest
    .spyOn(ActionSheetIOS, 'dismissActionSheet')
    .mockImplementation(() => {});
  const before = {
    window: Dimensions.get('window'),
    screen: Dimensions.get('screen'),
  };
  const controller =
    createNavigationController<AppNavigationRoute>('health-records');
  const load = jest.fn(async () => ({ records: [], nextCursor: null }));
  const physical = attached('right', openGeometry);
  const setWindow = (bounds: typeof ordinary.windowBounds) => {
    const metrics = { ...before.window, ...bounds };
    Dimensions.set({ window: metrics, screen: metrics });
  };
  setWindow(physical.windowBounds);
  const view = await render(
    <SafeAreaInsetsContext.Provider value={ordinary.safeAreaInsets}>
      <NavigationRouteAdapter
        controller={controller}
        compactChrome
        contentLayoutOwner={appContentLayoutOwner}
      >
        {actions =>
          actions.route.name === 'health-records' ? (
            <HealthRecordsRoute
              actions={actions}
              route="health-records"
              selection={null}
              loadObservations={load}
              loadMedicationData={loadEmptyHealthRecordsMedicationData}
              onSelectionChange={jest.fn()}
            />
          ) : (
            <View testID={actions.route.name} />
          )
        }
      </NavigationRouteAdapter>
    </SafeAreaInsetsContext.Provider>,
  );
  try {
    const listID = 'health-records-scroll';
    await screen.findByTestId(listID);
    await fireEvent(
      screen.getByTestId('navigation-keyboard-avoiding-root'),
      'layout',
      {
        persist: () => {},
        nativeEvent: { layout: physical.windowBounds },
      },
    );
    await changeGeometry(physical);
    expect(screen.getByTestId('navigation-right-rail')).toHaveProp(
      'layoutMode',
      'right',
    );
    const inset = async (visibleTop: number) => {
      const keyboard = keyboardBelow(physical, visibleTop);
      await changeGeometry({ ...physical, dockedKeyboardFrame: keyboard });
      await emitKeyboard(
        'keyboardWillShow',
        keyboardEvent({
          screenX: keyboard.x,
          screenY: keyboard.y,
          width: keyboard.width,
          height: keyboard.height,
        }),
      );
    };
    await inset(182);
    expect(screen.queryByTestId(hostedID)).toBeNull();
    expect(screen.queryByTestId('navigation-top-chrome')).toBeNull();
    expect(screen.getAllByTestId(listID)).toHaveLength(1);
    const direct = within(screen.getByTestId(escapeID)).getByTestId(importID);
    expect(screen.queryByTestId(toolbarMore)).toBeNull();
    expect(direct).toHaveStyle({ width: 44, height: 44 });
    const staleChoice = direct.props.onPress;
    const list = screen.getByTestId(listID);
    // The same real route still consumes the shared measured end obstruction.
    // The synthetic native frame witness does not assert compositor pixels.
    await fireEvent(screen.getByTestId('navigation-content-region'), 'layout', {
      nativeEvent: { layout: { x: 0, y: 0, width: 867, height: 182 } },
    });
    await fireEvent(
      screen.getByTestId('navigation-action-bar-overlay'),
      'layout',
      {
        nativeEvent: { layout: { x: 0, y: 138, width: 951, height: 44 } },
      },
    );
    expect(screen.getByTestId(listID)).toBe(list);
    expect(
      StyleSheet.flatten(list.props.contentContainerStyle).paddingBottom,
    ).toBeGreaterThanOrEqual(44);
    expect(sheet).not.toHaveBeenCalled();
    await inset(30);
    expect(screen.queryByTestId(escapeID)).toBeNull();
    expect(screen.queryByTestId(hostedID)).toBeNull();
    expect(screen.queryByTestId('navigation-top-chrome')).toBeNull();
    expect(screen.getByTestId('navigation-right-rail')).toHaveProp(
      'layoutMode',
      'right',
    );
    await act(() => staleChoice());
    expect(controller.getSnapshot().currentRoute.name).toBe('health-records');

    await changeGeometry({ windowDetached: windowID });
    await act(() => setWindow(ordinary.windowBounds));
    await emitKeyboard(
      'keyboardWillHide',
      keyboardEvent({
        screenX: 0,
        screenY: ordinary.windowBounds.height,
        width: ordinary.windowBounds.width,
        height: 0,
      }),
    );
    await changeGeometry({
      ...ordinary,
      navigationSide: 'bottom',
      windowObservationID: '74e9d247-3fa8-48b8-b191-b410e8735380',
    });
    await fireEvent(
      screen.getByTestId('navigation-visible-viewport'),
      'layout',
      { nativeEvent: { layout: ordinary.windowBounds } },
    );
    await fireEvent(
      screen.getByTestId('navigation-registered-heading-band'),
      'layout',
      {
        nativeEvent: {
          layout: {
            x: 0,
            y: 0,
            width: ordinary.windowBounds.width,
            height: 82,
          },
        },
      },
    );
    await fireEvent(
      screen.getByTestId('navigation-registered-heading-title'),
      'layout',
      {
        nativeEvent: { layout: { x: 20, y: 24, width: 132, height: 42 } },
      },
    );
    expect(screen.queryByTestId(escapeID)).toBeNull();
    expect(screen.queryByTestId('navigation-right-rail')).toBeNull();
    expect(
      StyleSheet.flatten(
        screen.getByTestId('navigation-content-region').props.style,
      ).top,
    ).toBe(ordinary.safeAreaInsets.top);
    expect(screen.getAllByTestId(importID)).toHaveLength(1);
    const current = within(screen.getByTestId(hostedID)).getByTestId(importID);
    expect(current).toHaveStyle({ width: 44, height: 44 });
    await fireEvent.press(current);
    expect(controller.getSnapshot().currentRoute.name).toBe('settings-privacy');
    expect(screen.getByTestId('settings-privacy')).toBeVisible();
  } finally {
    await view.unmount();
    await act(() => Dimensions.set(before));
    measure.mockRestore();
    sheet.mockRestore();
    dismiss.mockRestore();
  }
});
