import { reportShortRailMount } from '../../navigation/testSupport/reportShortRailMount';
import {
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react-native';
import { View } from 'react-native';
import { PublicToolSourceSheet } from '../../ragConversation/PublicToolSourceSheet';
import { ConfirmActionSheetSurface } from '../ConfirmActionSheetSurface';
import {
  geometryID,
  modalGeometry,
} from '../testSupport/fullScreenPhotoRailFixture';

const modalSensor = () =>
  screen.getByTestId(geometryID, { includeHiddenElements: true });

test('the public source reader retains Close without fabricating a top band before native measurement', async () => {
  const close = jest.fn();
  await render(
    <PublicToolSourceSheet
      state={{ key: 'local', choices: [] }}
      destination="Sources"
      close={close}
      open={jest.fn()}
    />,
  );
  const button = 'public-tool-source-close';
  const dock = () => screen.getByTestId('modal-direct-bottom-dock');
  expect(within(dock()).getByTestId(button)).toBeEnabled();
  // This test has no measured title/body aperture. Keep the reader title in
  // the existing scroll body and the direct stock fallback outside it.
  expect(screen.queryByTestId('floating-modal-action-overlay')).toBeNull();
  expect(screen.queryByTestId('floating-modal-action-header')).toBeNull();
  expect(
    within(screen.getByTestId('measured-modal-action-body')).getByRole(
      'header',
      {
        name: /Sources/,
      },
    ),
  ).toBeVisible();
  expect(screen.getAllByRole('header')).toHaveLength(1);
  await fireEvent(modalSensor(), 'geometryChange', {
    nativeEvent: modalGeometry('right'),
  });
  expect(screen.getByTestId(button + '-surface')).toHaveProp(
    'layoutMode',
    'right',
  );
  expect(screen.queryByTestId('floating-modal-action-overlay')).toBeNull();
  expect(screen.queryByTestId('modal-direct-bottom-dock')).toBeNull();
  expect(screen.getAllByRole('header')).toHaveLength(1);
  expect(screen.getByRole('header', { name: /Sources/ })).toBeVisible();
  await fireEvent(modalSensor(), 'geometryChange', {
    nativeEvent: {
      ...modalGeometry('right'),
      viewportBounds: { x: 0, y: 0, width: 440, height: 760 },
    },
  });
  await fireEvent.press(within(dock()).getByTestId(button));
  expect(close).toHaveBeenCalledTimes(1);
});

test('a two-action sheet keeps direct controls in its measured short rail and takes no unproved top slot', async () => {
  const cancel = jest.fn();
  const confirm = jest.fn();
  const view = await render(
    <ConfirmActionSheetSurface
      cancel={{
        id: 'page:cancel-preview',
        label: 'Cancel',
        testID: 'preview-cancel',
      }}
      confirm={{
        id: 'page:keep-preview',
        label: 'Keep',
        testID: 'preview-keep',
      }}
      confirmDisabled
      onCancel={cancel}
      onConfirm={confirm}
      dockTestID="preview-actions"
      windowTestID="preview-sheet"
    >
      <View testID="preview-content" />
    </ConfirmActionSheetSurface>,
  );
  try {
    expect(screen.getByTestId('preview-actions')).toBeVisible();
    expect(screen.queryByTestId('preview-actions-top-lane')).toBeNull();
    const first = modalGeometry('right');
    await fireEvent(modalSensor(), 'geometryChange', {
      nativeEvent: {
        ...first,
        windowObservationID: '22486980-d496-40a3-86e8-4cfe1674a462',
        viewportBounds: first.windowBounds,
        navigationWidth: 48,
        navigationFrame: { ...first.navigationFrame, height: 48 },
      },
    });
    expect(screen.queryByTestId('preview-actions-top-lane')).toBeNull();
    expect(screen.queryByTestId('preview-actions')).toBeNull();
    expect(screen.getByTestId('preview-content')).toBeVisible();
    await fireEvent(modalSensor(), 'geometryChange', {
      nativeEvent: modalGeometry('right'),
    });
    expect(screen.getByTestId('preview-actions')).toHaveProp(
      'layoutMode',
      'right',
    );
    expect(screen.getByTestId('preview-keep')).not.toBeEnabled();
    await fireEvent(modalSensor(), 'geometryChange', {
      nativeEvent: {
        ...modalGeometry('right'),
        dockedKeyboardFrame: { x: 0, y: 132, width: 880, height: 628 },
      },
    });
    expect(screen.getByTestId('preview-actions')).toHaveProp(
      'layoutMode',
      'right',
    );
    expect(screen.queryByTestId('preview-actions-top-lane')).toBeNull();
    const dock = screen.getByTestId('preview-actions');
    expect(dock.props.scrollRailPlan.pages).toEqual([
      ['page:cancel-preview'],
      ['page:keep-preview'],
    ]);
    expect(screen.queryByTestId('navigation-page-action-overflow')).toBeNull();
    const railActionOwner = dock.props.railActionOwner;
    await reportShortRailMount(dock, true, 1);
    await fireEvent(dock, 'action', {
      nativeEvent: { id: 'page:keep-preview', railActionOwner },
    });
    expect(confirm).not.toHaveBeenCalled();
    await fireEvent(dock, 'action', {
      nativeEvent: { id: 'page:cancel-preview', railActionOwner },
    });
    expect(cancel).toHaveBeenCalledTimes(1);
  } finally {
    await view.unmount();
  }
});

test.each([
  ['left', false],
  ['left', true],
  ['right', false],
  ['right', true],
] as const)(
  '%s first attached short rail with keyboard=%s keeps the reader off the top until measured',
  async (side, keyboard) => {
    const close = jest.fn();
    const view = await render(
      <PublicToolSourceSheet
        state={{ key: 'local', choices: [] }}
        destination="Sources"
        close={close}
        open={jest.fn()}
      />,
    );
    const button = 'public-tool-source-close';
    const windowObservationID = '22486980-d496-40a3-86e8-4cfe1674a462';
    const full = modalGeometry(side);
    const settled = {
      ...full,
      windowObservationID,
      navigationWidth: 48,
      viewportBounds: full.windowBounds,
      dockedKeyboardFrame: keyboard
        ? { x: 0, y: 132, width: 880, height: 628 }
        : undefined,
    };
    const emit = (nativeEvent: object) =>
      fireEvent(modalSensor(), 'geometryChange', { nativeEvent });
    try {
      // No earlier settled axis. This receipt proves occupancy, not enough
      // clearance to invent a side action or an overflow button.
      await emit({
        ...settled,
        navigationFrame: { ...full.navigationFrame, height: 48 },
      });
      expect(screen.queryByTestId('floating-modal-action-overlay')).toBeNull();
      expect(screen.queryByTestId('modal-direct-bottom-dock')).toBeNull();
      expect(screen.queryByTestId(button)).toBeNull();
      expect(screen.queryByTestId(button + '-surface')).toBeNull();
      expect(screen.getAllByRole('header', { name: /Sources/ })).toHaveLength(
        1,
      );
      const escapeOwners = view.container.queryAll(
        node =>
          node.props.accessibilityViewIsModal === true &&
          typeof node.props.onAccessibilityEscape === 'function',
      );
      expect(escapeOwners).toHaveLength(1);
      expect(escapeOwners[0]!.props.onAccessibilityEscape).not.toBe(close);
      await fireEvent(escapeOwners[0]!, 'accessibilityEscape');
      expect(close).toHaveBeenCalledTimes(1);
      await emit({
        ...settled,
        attachedRailReceipt: 'd6cd00f1-b25e-44a8-81aa-a484f5d968d5',
      });
      expect(screen.getByTestId(button + '-surface')).toHaveProp(
        'layoutMode',
        side,
      );
      expect(screen.queryByTestId('floating-modal-action-overlay')).toBeNull();
      expect(screen.queryByTestId('modal-direct-bottom-dock')).toBeNull();
      await emit({
        ...modalGeometry('compact'),
        windowObservationID: '3cd43aa2-8df7-4a2b-b997-58a0f5c95878',
      });
      expect(screen.getByTestId('modal-direct-bottom-dock')).toBeVisible();
      expect(screen.queryByTestId('floating-modal-action-overlay')).toBeNull();
      expect(screen.getAllByTestId(button)).toHaveLength(1);
      expect(screen.getAllByRole('header', { name: /Sources/ })).toHaveLength(
        1,
      );
    } finally {
      await view.unmount();
    }
  },
);
