import {
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react-native';
import { ActionSheetIOS, View } from 'react-native';
import { PublicToolSourceSheet } from '../../ragConversation/PublicToolSourceSheet';
import { ConfirmActionSheetSurface } from '../ConfirmActionSheetSurface';
import {
  geometryID,
  modalGeometry,
} from '../testSupport/fullScreenPhotoRailFixture';

const modalSensor = () =>
  screen.getByTestId(geometryID, { includeHiddenElements: true });

test('the public source reader uses top Close only when its own viewport has no rail', async () => {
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
  const header = () => screen.getByTestId('floating-modal-action-header');
  expect(within(header()).getByTestId(button)).toBeEnabled();
  // The title and the true overlay share the existing first content row.
  expect(
    within(header()).getByRole('header', { name: /Sources/ }),
  ).toBeVisible();
  expect(header()).toHaveStyle({ paddingStart: 24, paddingEnd: 76 });
  expect(
    within(header()).getByTestId('floating-modal-action-overlay'),
  ).toHaveStyle({
    position: 'absolute',
  });
  expect(screen.getAllByRole('header')).toHaveLength(1);
  await fireEvent(modalSensor(), 'geometryChange', {
    nativeEvent: modalGeometry('right'),
  });
  expect(screen.getByTestId(button + '-surface')).toHaveProp(
    'layoutMode',
    'right',
  );
  expect(screen.queryByTestId('floating-modal-action-header')).toBeNull();
  expect(screen.getAllByRole('header')).toHaveLength(1);
  expect(screen.getByRole('header', { name: /Sources/ })).toBeVisible();
  await fireEvent(modalSensor(), 'geometryChange', {
    nativeEvent: {
      ...modalGeometry('right'),
      viewportBounds: { x: 0, y: 0, width: 440, height: 760 },
    },
  });
  await fireEvent.press(within(header()).getByTestId(button));
  expect(close).toHaveBeenCalledTimes(1);
});

test('a two-action sheet uses the same side or compact top at the current proven location', async () => {
  const cancel = jest.fn();
  const confirm = jest.fn();
  const menu = jest
    .spyOn(ActionSheetIOS, 'showActionSheetWithOptions')
    .mockImplementation(() => {});
  const dismiss = jest
    .spyOn(ActionSheetIOS, 'dismissActionSheet')
    .mockImplementation(() => {});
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
    expect(screen.getByTestId('preview-actions-top-lane')).toBeVisible();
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
    await fireEvent.press(
      screen.getByTestId('navigation-page-action-overflow'),
    );
    const [options, select] = menu.mock.calls[0]!;
    expect(options.disabledButtonIndices).toEqual([1]);
    select(1);
    expect(confirm).not.toHaveBeenCalled();
    await fireEvent.press(
      screen.getByTestId('navigation-page-action-overflow'),
    );
    menu.mock.calls[1]![1](0);
    expect(cancel).toHaveBeenCalledTimes(1);
  } finally {
    await view.unmount();
    menu.mockRestore();
    dismiss.mockRestore();
  }
});
