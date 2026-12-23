import '../../../test-support/mocks/safeArea';
import { requestSharedBack } from '../../../test-support/requestSharedBack';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { StyleSheet, View } from 'react-native';
import { createNavigationController } from '../navigationController';
import { NavigationRouteAdapter } from '../NavigationRouteAdapter';
import { NavigationGlassFallbackSurface } from '../NavigationGlassFallbackSurface';
import { useNavigationRouteActions } from '../useNavigationRouteActions';
import { useNavigationLeaveStateRegistration } from '../useNavigationLeaveStateRegistration';
import type { NavigationRouteAction } from '../useNavigationPrimaryAction';
import { NAVIGATION_MINIMUM_ACTION_TARGET } from '../navigationLayout';
import { appSpacing } from '../../layout/appSpacing';

const save = jest.fn(),
  cancel = jest.fn();
const reason = 'Pending review is required';
const actions: readonly NavigationRouteAction[] = [
  {
    id: 'save-pending',
    label: 'Save',
    accessibilityLabel: 'Save',
    testID: 'pending-save',
    systemImageName: 'checkmark',
    disabled: true,
    directCommit: { kind: 'save', reason },
    onPress: save,
  },
  {
    id: 'cancel-pending',
    label: 'Cancel',
    accessibilityLabel: 'Cancel',
    testID: 'pending-cancel',
    systemImageName: 'xmark',
    directCommit: { kind: 'cancel' },
    onPress: cancel,
  },
];
function PendingRoute() {
  useNavigationLeaveStateRegistration({
    canLeave: true,
    hasUnsavedChanges: false,
    isRecording: false,
    hasOngoingOperation: false,
    revision: 0,
    inputRevision: 0,
  });
  useNavigationRouteActions(actions);
  // No fake registered title donor: this actual route's full-width body
  // cannot lend a top action band.
  return <View testID="pending-body" />;
}
const viewport = { x: 0, y: 0, width: 390, height: 800 };
async function enter(hasHinge = true) {
  const controller = createNavigationController<'root' | 'detail'>('root');
  const view = await render(
    <NavigationRouteAdapter
      controller={controller}
      compactChrome
      surface={NavigationGlassFallbackSurface}
      leaveState={{
        readState: () => ({
          hasUnsavedChanges: false,
          isRecording: false,
          hasOngoingOperation: false,
          revision: 0,
          inputRevision: 0,
        }),
      }}
    >
      {({ route }) =>
        route.name === 'detail' ? (
          <PendingRoute />
        ) : (
          <View testID="pending-root" />
        )
      }
    </NavigationRouteAdapter>,
  );
  await act(async () => {
    controller.push('detail');
  });
  const resize = async (width: number) => {
    const frame = { ...viewport, width };
    const sensor = screen
      .getAllByTestId('navigation-window-geometry-sensor', {
        includeHiddenElements: true,
      })
      .at(-1)!;
    await fireEvent(sensor, 'geometryChange', {
      nativeEvent: {
        windowBounds: viewport,
        viewportBounds: frame,
        windowObservationID: 'd9c660be-76b3-45e0-89bd-a5baa7d4cf23',
        safeAreaInsets: { top: 0, bottom: 0, left: 0, right: 0 },
        reservedRegionsSupported: true,
        reservedRegions: [],
        hasHinge,
      },
    });
    await fireEvent(
      screen.getByTestId('navigation-visible-viewport'),
      'layout',
      { nativeEvent: { layout: frame } },
    );
  };
  return { controller, view, resize };
}

type Node = ReturnType<typeof screen.getByTestId>;
const flatten = (node: Node) => StyleSheet.flatten(node.props.style);
function minTargetWidth(node: Node) {
  const styles = flatten(node);
  return Math.max(
    NAVIGATION_MINIMUM_ACTION_TARGET,
    typeof styles?.width === 'number' ? styles.width : 0,
    typeof styles?.minWidth === 'number' ? styles.minWidth : 0,
  );
}

test('a 59pt safe Duo without a side rail retains every direct decision and its Back', async () => {
  save.mockClear();
  cancel.mockClear();
  const { controller, view, resize } = await enter();
  try {
    const body = screen.getByTestId('pending-body');
    await resize(59);
    expect(screen.queryByTestId('navigation-top-chrome')).toBeNull();
    // The physical aperture exceeds 44pt: decorative gutters cannot erase it.
    expect(
      screen.getAllByTestId('pending-save', { includeHiddenElements: true }),
    ).toHaveLength(1);
    expect(
      screen.getAllByTestId('pending-cancel', { includeHiddenElements: true }),
    ).toHaveLength(1);
    expect(screen.getAllByTestId('navigation-back')).toHaveLength(1);
    expect(screen.getByText(reason)).toBeVisible();
    expect(screen.getByTestId('pending-body')).toBe(body);
    const pager = screen.getByTestId('navigation-floating-action-pages');
    const backDock = screen.getByTestId('navigation-direct-pending-back');
    expect(backDock.parent).toHaveStyle({ flexDirection: 'column', width: 44 });
    await fireEvent.scroll(pager, {
      nativeEvent: { contentOffset: { x: 0, y: 0 } },
    });
    expect(screen.getByTestId('pending-save')).toBeDisabled();
    await fireEvent.press(screen.getByTestId('pending-save'));
    expect(save).not.toHaveBeenCalled();
    expect(screen.getByTestId('navigation-back')).toBeVisible();
    await fireEvent.scroll(pager, {
      nativeEvent: { contentOffset: { x: 44, y: 0 } },
    });
    expect(screen.getByTestId('pending-cancel')).toBeEnabled();
    const queued = screen.getByTestId('pending-cancel').props
      .onPress as () => void;
    await fireEvent.press(screen.getByTestId('pending-cancel'));
    await resize(96);
    expect(
      screen.getByTestId('navigation-direct-pending-back').parent,
    ).toHaveStyle({
      flexDirection: 'row',
      width: 96,
    });
    await act(async () => queued());
    expect(screen.getByTestId('pending-body')).toBe(body);
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(save).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByTestId('navigation-back'));
    expect(controller.getSnapshot().currentRoute.name).toBe('root');
  } finally {
    await view.unmount();
  }
});

test('a measured 124pt Duo pending row cannot demand more complete hit width than it owns', async () => {
  const { view, resize } = await enter();
  try {
    await resize(124);
    const back = screen.getByTestId('navigation-back');
    const saveTarget = screen.queryByTestId('pending-save');
    const cancelTarget = screen.getByTestId('pending-cancel');
    const shared = screen.getByTestId('navigation-direct-pending-back').parent!;
    if (flatten(shared)?.flexDirection === 'row') {
      // Real mounted fallback node minWidth is 72 before its parent chrome;
      // task controls are exact 44pt. A horizontal group claiming 124pt may
      // not exceed even that conservative physical lower bound.
      const taskNodes = [saveTarget, cancelTarget].filter(
        (node): node is Node => node != null,
      );
      const needed =
        minTargetWidth(back) +
        taskNodes.reduce((sum, node) => sum + minTargetWidth(node), 0) +
        appSpacing.sm * Math.max(0, taskNodes.length - 1);
      expect(needed).toBeLessThanOrEqual(124);
    }
    expect(screen.getAllByTestId('navigation-back')).toHaveLength(1);
    expect(
      screen.getAllByTestId('pending-save', { includeHiddenElements: true }),
    ).toHaveLength(1);
    expect(
      screen.getAllByTestId('pending-cancel', { includeHiddenElements: true }),
    ).toHaveLength(1);
  } finally {
    await view.unmount();
  }
});

test('ordinary phone pending dock retains tasks even at 59pt without any discrete Back', async () => {
  save.mockClear();
  cancel.mockClear();
  const { controller, view, resize } = await enter(false);
  try {
    const body = screen.getByTestId('pending-body');
    await resize(59);
    expect(screen.queryByTestId('navigation-back')).toBeNull();
    expect(screen.queryByTestId('navigation-direct-pending-back')).toBeNull();
    expect(screen.queryByTestId('navigation-top-chrome')).toBeNull();
    const dock = screen.getByTestId('navigation-direct-pending-dock');
    expect(dock.parent).toHaveStyle({ width: 44 });
    const pager = screen.getByTestId('navigation-floating-action-pages');
    await fireEvent.scroll(pager, {
      nativeEvent: { contentOffset: { x: 0, y: 0 } },
    });
    expect(screen.getByTestId('pending-save')).toBeDisabled();
    await fireEvent.press(screen.getByTestId('pending-save'));
    await fireEvent.scroll(pager, {
      nativeEvent: { contentOffset: { x: 44, y: 0 } },
    });
    const queued = screen.getByTestId('pending-cancel').props
      .onPress as () => void;
    await fireEvent.press(screen.getByTestId('pending-cancel'));
    await resize(124);
    expect(screen.queryByTestId('navigation-back')).toBeNull();
    expect(screen.getByTestId('pending-save')).toBeDisabled();
    expect(screen.getByTestId('pending-cancel')).toBeEnabled();
    await act(async () => queued());
    expect(screen.getByTestId('pending-body')).toBe(body);
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(save).not.toHaveBeenCalled();
    await requestSharedBack();
    expect(controller.getSnapshot().currentRoute.name).toBe('root');
  } finally {
    await view.unmount();
  }
});
