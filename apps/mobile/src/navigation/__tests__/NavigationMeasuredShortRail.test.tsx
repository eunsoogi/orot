import { reportShortRailMount } from '../testSupport/reportShortRailMount';
import '../../../test-support/mocks/safeArea';
import { act, fireEvent, screen } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';
import { mockMeasureInWindow } from '../../../test-support/measureInWindow';
import { NavigationGlassFallbackSurface } from '../NavigationGlassFallbackSurface';
import { openGeometry } from '../testSupport/navigationOpenGeometry';
import { leftSplitGeometry } from '../testSupport/navigationSplitGeometry';
import {
  attached,
  keyboardBelow,
  mountRailActions,
  windowID,
} from '../testSupport/physicalRailHarness';

const rail = () => screen.getByTestId('navigation-right-rail');
const escapeID = 'navigation-unfit-rail-escape';

const shortRailReceipt = (mounted: boolean, order: number) =>
  reportShortRailMount(rail(), mounted, order);

test.each([
  ['left', leftSplitGeometry, 64],
  ['right', openGeometry, 188],
] as const)(
  'keeps direct page controls on the proven %s rail and restores it when the keyboard leaves',
  async (side, fixture, keyboardTop) => {
    const host = await mountRailActions();
    const geometry = attached(side, fixture);
    await host.report(geometry);
    const before = StyleSheet.flatten(
      screen.getByTestId('navigation-content-region').props.style,
    );
    const short = keyboardBelow(geometry, keyboardTop);
    await host.report({ ...geometry, dockedKeyboardFrame: short });
    await host.resizeForKeyboard(short.height);
    const clip = rail().props.scrollRailPlan;
    expect(rail()).toHaveProp('layoutMode', side);
    expect(clip).toMatchObject({
      side,
      clip: { height: 48 },
      pages: [
        ['page:add'],
        ['page:save'],
        ['page:delete'],
        ['page:voice'],
        ['tab-overview'],
        ['tab-diet'],
        ['tab-records'],
      ],
    });
    expect(screen.queryByTestId('navigation-page-action-overflow')).toBeNull();
    expect(screen.queryByTestId('navigation-top-chrome')).toBeNull();
    expect(screen.queryByTestId('navigation-bottom-single-row')).toBeNull();
    expect(
      StyleSheet.flatten(
        screen.getByTestId('navigation-content-region').props.style,
      ),
    ).toEqual(before);
    const current = rail().props.railActionOwner;
    await fireEvent(rail(), 'action', {
      nativeEvent: { id: 'page:add', railActionOwner: current },
    });
    expect(host.onAdd).not.toHaveBeenCalled();
    await shortRailReceipt(true, 1);
    expect(rail().props.shortRailMountRequest.granted).toBe(true);
    await fireEvent(rail(), 'action', {
      nativeEvent: { id: 'page:add', railActionOwner: current },
    });
    await fireEvent(rail(), 'action', {
      nativeEvent: { id: 'page:save', railActionOwner: current },
    });
    await fireEvent(rail(), 'action', {
      nativeEvent: { id: 'page:voice', railActionOwner: current },
    });
    expect(host.onAdd).toHaveBeenCalledTimes(1);
    expect(host.onSave).toHaveBeenCalledTimes(1);
    expect(host.onVoice).not.toHaveBeenCalled();

    const late = rail().props.onAction;
    const sensor = screen.getByTestId('navigation-window-geometry-sensor', {
      includeHiddenElements: true,
    });
    await act(() => {
      sensor.props.onGeometryChange({
        nativeEvent: { windowDetached: windowID },
      });
      late({ nativeEvent: { id: 'page:delete', railActionOwner: current } });
      sensor.props.onGeometryChange({
        nativeEvent: { ...geometry, dockedKeyboardFrame: short },
      });
    });
    expect(host.onDelete).not.toHaveBeenCalled();

    const minimum = keyboardBelow(geometry, keyboardTop - 4);
    await host.report({ ...geometry, dockedKeyboardFrame: minimum });
    await host.resizeForKeyboard(minimum.height);
    expect(rail().props.scrollRailPlan).toMatchObject({
      clip: { height: 44 },
      pages: clip.pages,
    });
    expect(screen.queryByTestId('navigation-unfit-rail-escape')).toBeNull();
    expect(screen.queryByTestId('navigation-top-chrome')).toBeNull();
    expect(
      StyleSheet.flatten(
        screen.getByTestId('navigation-content-region').props.style,
      ),
    ).toEqual(before);
    const unfit = keyboardBelow(geometry, keyboardTop - 6);
    await host.report({ ...geometry, dockedKeyboardFrame: unfit });
    await host.resizeForKeyboard(unfit.height);
    expect(rail()).toHaveProp('layoutMode', side);
    expect(rail().props.scrollRailPlan).toBeUndefined();
    expect(screen.getByTestId('navigation-unfit-rail-escape')).toBeVisible();
    expect(screen.queryByTestId('navigation-top-chrome')).toBeNull();
    await host.report(geometry);
    await host.resizeForKeyboard(0);
    expect(screen.getByTestId('fixture-delete')).toBeVisible();
  },
);

test('the existing escape takes over only when the current React host rejects a complete rail', async () => {
  const geo = attached('right', openGeometry);
  const keyboard = keyboardBelow(geo, 184);
  const clip = { x: geo.navigationFrame.x, y: 128, width: 48, height: 44 };
  let frame = { x: clip.x - 2, y: clip.y - 2, width: 52, height: 48 };
  const read = mockMeasureInWindow(function (
    this: {
      props?: { testID?: string };
    },
    receive,
  ) {
    if (this.props?.testID === 'navigation-right-rail')
      receive(frame.x, frame.y, frame.width, frame.height);
  });
  const host = await mountRailActions(false, NavigationGlassFallbackSurface);
  try {
    await host.report(geo);
    await host.report({ ...geo, dockedKeyboardFrame: keyboard });
    await host.resizeForKeyboard(keyboard.height);
    expect(screen.getByTestId('navigation-short-rail')).toBeVisible();
    expect(screen.queryByTestId(escapeID)).toBeNull();
    const add = screen.getByTestId('fixture-add');
    await fireEvent.press(add);
    expect(host.onAdd).toHaveBeenCalledTimes(1);
    const retired = add.props.onPress;
    frame = { ...frame, x: clip.x + 1 };
    const remeasure = () =>
      fireEvent(rail(), 'layout', { nativeEvent: { layout: frame } });
    await remeasure();
    expect(screen.queryByTestId('navigation-short-rail')).toBeNull();
    expect(screen.getAllByTestId(escapeID)).toHaveLength(1);
    retired();
    expect(host.onAdd).toHaveBeenCalledTimes(1);
    frame = { ...frame, x: clip.x - 2 };
    await remeasure();
    expect(screen.queryByTestId(escapeID)).toBeNull();
    expect(screen.getByTestId('navigation-short-rail')).toBeVisible();
    await fireEvent.press(screen.getByTestId('fixture-add'));
    expect(host.onAdd).toHaveBeenCalledTimes(2);
  } finally {
    await host.unmount();
    read.mockRestore();
  }
});

test('the attached UIKit receipt arbitrates the same escape and discards retired receipts', async () => {
  const host = await mountRailActions();
  try {
    const geo = attached('right', openGeometry);
    const keyboard = keyboardBelow(geo, 184);
    await host.report(geo);
    await host.report({ ...geo, dockedKeyboardFrame: keyboard });
    await host.resizeForKeyboard(keyboard.height);
    const initial = rail().props;
    expect(initial.shortRailMountRequest.granted).toBe(false);
    expect(screen.queryByTestId(escapeID)).toBeNull();
    await shortRailReceipt(false, 3);
    expect(screen.getAllByTestId(escapeID)).toHaveLength(1);
    await shortRailReceipt(true, 2);
    expect(screen.getAllByTestId(escapeID)).toHaveLength(1);
    await shortRailReceipt(true, 4);
    expect(rail().props.shortRailMountRequest.granted).toBe(true);
    expect(screen.queryByTestId(escapeID)).toBeNull();
    await host.report({ windowDetached: windowID });
    await host.report({ ...geo, dockedKeyboardFrame: keyboard });
    await fireEvent(rail(), 'shortRailMount', {
      nativeEvent: {
        request: initial.shortRailMountRequest.request,
        plan: initial.scrollRailPlan.identity,
        order: 5,
        mounted: true,
      },
    });
    expect(rail().props.shortRailMountRequest.granted).toBe(false);
  } finally {
    await host.unmount();
  }
});
