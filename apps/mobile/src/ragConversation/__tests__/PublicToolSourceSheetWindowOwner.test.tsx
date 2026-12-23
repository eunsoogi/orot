import '../../../test-support/mocks/safeArea';
import {
  act,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react-native';
import {
  modalWindowSensorID,
  tallModalPresenter,
  firstShortModal,
} from '../../layout/testSupport/firstShortModalGeometryFixture';
import { mockMeasuredModalBody } from '../../layout/testSupport/measuredModalBodyFixture';
import { NavigationGeometryProvider } from '../../navigation/NavigationGeometryProvider';
import {
  PublicToolSourceSheet,
  type PublicToolSourceSheetState,
} from '../PublicToolSourceSheet';
const geometry = tallModalPresenter('right');
const modalID = 'conversation-public-tool-source-sheet';
const nativeID = 'public-tool-source-close-surface';
const actionID = 'page:measured-modal-close';
async function present() {
  const close = jest.fn(),
    open = jest.fn();
  const surface = (state: PublicToolSourceSheetState | null) => (
    <NavigationGeometryProvider>
      {state && (
        <PublicToolSourceSheet
          state={state}
          destination="Synthetic source"
          close={close}
          open={open}
        />
      )}
    </NavigationGeometryProvider>
  );
  const ui = await render(surface(null));
  const parent = screen.getByTestId(modalWindowSensorID, {
    includeHiddenElements: true,
  });
  await fireEvent(parent, 'geometryChange', { nativeEvent: geometry });
  await ui.rerender(
    surface({
      key: 'public-synthetic',
      choices: [
        { title: 'Synthetic verified source', url: 'https://example.invalid/' },
      ],
    }),
  );
  const sheet = await screen.findByTestId(modalID);
  const sensor = within(sheet).getByTestId(modalWindowSensorID, {
    includeHiddenElements: true,
  });
  return { close, open, sheet, sensor };
}
const actionPacket = (railActionOwner: string) => ({
  nativeEvent: { id: actionID, railActionOwner },
});
function escapeHandler() {
  let owner = screen.getByRole('header');
  while (!owner.props.onAccessibilityEscape && owner.parent)
    owner = owner.parent;
  expect(typeof owner.props.onAccessibilityEscape).toBe('function');
  return owner.props.onAccessibilityEscape as () => void;
}

test('active full-window reader OS requestClose still works independently of no-fit measured controls', async () => {
  const body = mockMeasuredModalBody();
  try {
    const { sheet, sensor, close, open } = await present();
    await fireEvent(sensor, 'geometryChange', {
      nativeEvent: firstShortModal('right', 98),
    });
    expect(screen.queryByTestId('public-tool-source-close-escape')).toBeNull();
    await fireEvent(sheet, 'requestClose');
    expect(close).toHaveBeenCalledTimes(1);
    expect(open).not.toHaveBeenCalled();
  } finally {
    body.restore();
  }
});

test('current source reader retains same content but old AX request loses explicit UIWindow authority like old rail request', async () => {
  const body = mockMeasuredModalBody();
  try {
    const { sensor, close, open } = await present();
    await fireEvent(sensor, 'geometryChange', { nativeEvent: geometry });
    const native = screen.getByTestId(nativeID);
    expect(native).toHaveProp('layoutMode', 'right');
    const currentOwner = native.props.railActionOwner;
    expect(currentOwner).toEqual(expect.any(String));
    const oldNative = native.props.onAction;
    const oldAX = escapeHandler();
    const header = screen.getByRole('header');
    const link = screen.getByRole('link');
    await act(() => oldAX());
    expect(close).toHaveBeenCalledTimes(1);
    let n = -1,
      ax = -1;
    await act(() => {
      sensor.props.onGeometryChange({
        nativeEvent: { windowDetached: geometry.windowObservationID },
      });
      oldNative(actionPacket(currentOwner));
      n = close.mock.calls.length;
      oldAX();
      ax = close.mock.calls.length;
    });
    expect(n).toBe(1);
    expect(screen.getByRole('header')).toBe(header);
    expect(screen.getByRole('link')).toBe(link);
    expect(screen.queryByTestId(nativeID)).toBeNull();
    expect(open).not.toHaveBeenCalled();
    await fireEvent(sensor, 'geometryChange', { nativeEvent: geometry });
    expect(screen.getByTestId(nativeID).props.railActionOwner).not.toBe(
      currentOwner,
    );
    await act(() => oldNative(actionPacket(currentOwner)));
    expect(close).toHaveBeenCalledTimes(ax);
    await act(() => escapeHandler()());
    expect(close).toHaveBeenCalledTimes(ax + 1);
    expect(ax).toBe(1);
  } finally {
    body.restore();
  }
});
