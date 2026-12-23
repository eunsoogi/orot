import {
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react-native';
import { View, type HostInstance } from 'react-native';
import { ConfirmActionSheetSurface } from '../ConfirmActionSheetSurface';
import {
  geometryID,
  modalGeometry,
} from '../testSupport/fullScreenPhotoRailFixture';
import { reportShortRailMount } from '../../navigation/testSupport/reportShortRailMount';
import { mockMeasureInWindow } from '../../../test-support/measureInWindow';

const surface = 'measured-modal-action-surface';
const body = 'measured-modal-action-body';
const dock = 'confirm-recovery-bottom';
const cancelID = 'cancel';
const confirmID = 'confirm';
const railID = 'confirm-actions';
const host = { x: 0, y: 34, width: 880, height: 710 };

function subject(cancel: () => void, confirm: () => void, disabled = false) {
  return (
    <ConfirmActionSheetSurface
      cancel={{ id: 'page:cancel', label: 'Cancel', testID: cancelID }}
      confirm={{ id: 'page:confirm', label: 'Confirm', testID: confirmID }}
      confirmDisabled={disabled}
      onCancel={cancel}
      onConfirm={confirm}
      dockTestID={railID}
      windowTestID="confirm-recovery"
    >
      <View testID="retained-body" />
    </ConfirmActionSheetSurface>
  );
}

function measure() {
  const root = mockMeasureInWindow(function (
    this: { readonly props?: { readonly testID?: string } },
    read,
  ) {
    if (this.props?.testID === surface)
      read(host.x, host.y, host.width, host.height);
  });
  const child = jest
    .spyOn(
      (
        View as unknown as {
          prototype: {
            measureLayout: (
              root: HostInstance,
              read: (
                x: number,
                y: number,
                width: number,
                height: number,
              ) => void,
            ) => void;
          };
        }
      ).prototype,
      'measureLayout',
    )
    .mockImplementation(function (
      this: { readonly props?: { readonly testID?: string } },
      _root,
      read,
    ) {
      if (this.props?.testID === body) read(0, 0, host.width, host.height);
    });
  return () => {
    root.mockRestore();
    child.mockRestore();
  };
}

const emit = (nativeEvent: object) =>
  fireEvent(
    screen.getByTestId(geometryID, { includeHiddenElements: true }),
    'geometryChange',
    { nativeEvent },
  );

test.each(['left', 'right'] as const)(
  'first attached short %s contour recovers existing controls only in a measured lower dock',
  async side => {
    const restore = measure();
    const cancel = jest.fn(),
      confirm = jest.fn();
    const view = await render(subject(cancel, confirm, true));
    try {
      const retained = screen.getByTestId('retained-body');
      const full = modalGeometry(side);
      await emit({
        ...full,
        viewportBounds: full.windowBounds,
        navigationWidth: 48,
        navigationFrame: { ...full.navigationFrame, height: 48 },
      });
      const fallback = screen.getByTestId(dock);
      expect(within(fallback).getByTestId(cancelID)).toBeEnabled();
      expect(within(fallback).getByTestId(confirmID)).not.toBeEnabled();
      expect(screen.queryByTestId(railID + '-top-lane')).toBeNull();
      expect(screen.getByTestId('retained-body')).toBe(retained);
      const stale = within(fallback).getByTestId(cancelID).props.onPress;
      await fireEvent.press(within(fallback).getByTestId(confirmID));
      expect(confirm).not.toHaveBeenCalled();
      await emit(full);
      expect(screen.queryByTestId(dock)).toBeNull();
      expect(screen.getByTestId(railID)).toHaveProp('layoutMode', side);
      stale();
      expect(cancel).not.toHaveBeenCalled();
    } finally {
      restore();
      await view.unmount();
    }
  },
);

test('a rejected keyboard-short rail recovers both controls and retires the old lower owner when mounted again', async () => {
  const restore = measure();
  const cancel = jest.fn(),
    confirm = jest.fn();
  const view = await render(subject(cancel, confirm));
  try {
    const full = modalGeometry('right');
    await emit(full);
    await emit({
      ...full,
      viewportBounds: full.windowBounds,
      navigationWidth: 48,
      dockedKeyboardFrame: { x: 440, y: 132, width: 440, height: 628 },
    });
    const nativeRail = screen.getByTestId(railID);
    expect(nativeRail.props.scrollRailPlan.pages).toEqual([
      ['page:cancel'],
      ['page:confirm'],
    ]);
    await reportShortRailMount(nativeRail, true, 1);
    expect(screen.queryByTestId(dock)).toBeNull();
    await reportShortRailMount(screen.getByTestId(railID), false, 2);
    const fallback = screen.getByTestId(dock);
    expect(within(fallback).getByTestId(cancelID)).toBeVisible();
    await fireEvent.press(within(fallback).getByTestId(confirmID));
    expect(confirm).toHaveBeenCalledTimes(1);
    const stale = within(fallback).getByTestId(cancelID).props.onPress;
    expect(screen.queryByTestId(railID + '-top-lane')).toBeNull();
    await reportShortRailMount(screen.getByTestId(railID), true, 3);
    expect(screen.queryByTestId(dock)).toBeNull();
    stale();
    expect(cancel).not.toHaveBeenCalled();
  } finally {
    restore();
    await view.unmount();
  }
});

test('partial docked keyboard keeps a measured lower aperture beside it', async () => {
  const restore = measure();
  const cancel = jest.fn(),
    confirm = jest.fn();
  const view = await render(subject(cancel, confirm));
  try {
    const full = modalGeometry('right');
    await emit({
      ...full,
      viewportBounds: full.windowBounds,
      navigationWidth: 48,
      navigationFrame: { ...full.navigationFrame, height: 48 },
      dockedKeyboardFrame: { x: 440, y: 70, width: 440, height: 690 },
    });
    const fallback = screen.getByTestId(dock);
    expect(fallback).toHaveStyle({ marginBottom: 0 });
    expect(within(fallback).getByTestId(cancelID)).toBeVisible();
    await fireEvent.press(within(fallback).getByTestId(confirmID));
    expect(confirm).toHaveBeenCalledTimes(1);
  } finally {
    restore();
    await view.unmount();
  }
});
