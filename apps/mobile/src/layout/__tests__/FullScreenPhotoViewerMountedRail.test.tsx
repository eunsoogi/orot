import {
  NavigationGeometryProvider,
  useNavigationGeometry,
} from '../../navigation/NavigationGeometryProvider';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import {
  close,
  key,
  expectCloseOutsideZoom,
  modalGeometry,
  modalSensor,
  present,
  rail,
  setPhotoRailViewport,
} from '../testSupport/fullScreenPhotoRailFixture';

test('fullscreen Close stays singular through a missing presenter receipt and accepts positive loss of its side', async () => {
  setPhotoRailViewport({ width: 880, height: 760, fontScale: 1, scale: 2 });
  await render(present(rail('right')));
  await fireEvent(modalSensor(), 'geometryChange', {
    nativeEvent: { ...modalGeometry('right'), navigationWidth: 48 },
  });
  expectCloseOutsideZoom('right');
  await fireEvent(modalSensor(), 'geometryChange', {
    nativeEvent: {
      ...modalGeometry('right'),
      hingeObservationPending: true,
      navigationWidth: undefined,
      navigationSide: undefined,
      navigationFrame: undefined,
      attachedRailReceipt: undefined,
    },
  });
  await fireEvent.press(expectCloseOutsideZoom('right'));
  expect(close).toHaveBeenCalledTimes(1);
  await fireEvent(modalSensor(), 'geometryChange', {
    nativeEvent: {
      ...modalGeometry('right'),
      hasHinge: false,
      navigationFrame: undefined,
      navigationSide: undefined,
    },
  });
  const button = expectCloseOutsideZoom('top');
  await fireEvent.press(button);
  expect(close).toHaveBeenCalledTimes(2);
});

test.each(['left', 'right'] as const)(
  'current %s photo actions keep their mounted lease when measurements are pending',
  async side => {
    setPhotoRailViewport({ width: 880, height: 760, fontScale: 1, scale: 2 });
    await render(present(rail(side)));
    expect(screen.getAllByRole('button')).toHaveLength(1);
    const base = modalGeometry(side);
    const emit = (nativeEvent: object) =>
      fireEvent(modalSensor(), 'geometryChange', { nativeEvent });
    await emit({ ...base, attachedRailReceipt: undefined });
    const surface = () => screen.getByTestId(key + '-close-surface');
    const owner = surface().props.railActionOwner;
    expect(owner).toEqual(expect.any(String));
    const pending = {
      ...base,
      hasHinge: undefined,
      hingeObservationPending: true,
    };
    await emit(pending);
    expect(surface()).toHaveProp('railActionOwner', owner);
    expect(expectCloseOutsideZoom(side)).toBeEnabled();
    await fireEvent(surface(), 'action', {
      nativeEvent: { id: 'page:close-photo' },
    });
    expect(close).not.toHaveBeenCalled();
    await fireEvent.press(expectCloseOutsideZoom(side));
    expect(close).toHaveBeenCalledTimes(1);
    const changedWindow = { ...base.windowBounds, width: 760, height: 880 };
    await emit({
      ...pending,
      windowBounds: changedWindow,
      viewportBounds: changedWindow,
      navigationFrame: undefined,
      navigationSide: undefined,
      attachedRailReceipt: undefined,
    });
    expect(screen.queryAllByRole('button')).toHaveLength(0);
    expect(screen.queryByTestId(key + '-close-surface')).toBeNull();
    await fireEvent(screen.getByTestId(key + '-stage'), 'accessibilityEscape');
    expect(close).toHaveBeenCalledTimes(2);
    await emit(modalGeometry('compact'));
    await fireEvent.press(expectCloseOutsideZoom('top'));
    expect(close).toHaveBeenCalledTimes(3);
  },
);

function PhotoAfterPresenterMeasurement({
  uri,
  remove,
}: {
  uri: string;
  remove: () => void;
}) {
  return useNavigationGeometry() ? present(rail('right'), remove, uri) : null;
}

test('a covered presenter cannot lend a callback to a replaced photo; the current Delete and Close still work', async () => {
  setPhotoRailViewport({ width: 880, height: 760, fontScale: 1, scale: 2 });
  const first = jest.fn();
  const next = jest.fn();
  const subject = (uri: string, remove: () => void) => (
    <NavigationGeometryProvider>
      <PhotoAfterPresenterMeasurement uri={uri} remove={remove} />
    </NavigationGeometryProvider>
  );
  const view = await render(subject('file:///synthetic-first.jpg', first));
  const geometry = modalGeometry('right');
  await fireEvent(
    screen.getByTestId('navigation-window-geometry-sensor', {
      includeHiddenElements: true,
    }),
    'geometryChange',
    { nativeEvent: geometry },
  );
  expect(screen.getByTestId(key).props.presentationStyle).toBe(
    'overFullScreen',
  );
  await fireEvent(modalSensor(), 'geometryChange', {
    nativeEvent: { ...geometry, attachedRailReceipt: undefined },
  });
  const native = () => screen.getByTestId(key + '-close-surface');
  const { railActionOwner, onAction: aged } = native().props;
  await view.rerender(subject('file:///synthetic-replacement.jpg', next));
  expect(native()).not.toHaveProp('railActionOwner', railActionOwner);
  const stale = { nativeEvent: { id: 'page:delete-photo', railActionOwner } };
  await act(() => aged(stale));
  await fireEvent(native(), 'action', stale);
  expect(first).not.toHaveBeenCalled();
  expect(next).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByTestId(key + '-delete'));
  await fireEvent.press(screen.getByTestId(key + '-close'));
  expect(next).toHaveBeenCalledTimes(1);
  expect(close).toHaveBeenCalledTimes(1);
});

const packet = (railActionOwner: string) => ({
  nativeEvent: {
    id: 'page:close-photo',
    railActionOwner,
  },
});
const measured = modalGeometry('right');
const viewStage = () => screen.getByTestId(key + '-stage');
function escapeHandler() {
  let owner = viewStage();
  while (!owner.props.onAccessibilityEscape && owner.parent)
    owner = owner.parent;
  expect(typeof owner.props.onAccessibilityEscape).toBe('function');
  return owner.props.onAccessibilityEscape as () => void;
}

test('queued AX escape must retire with an explicitly detached owner, but live reattachment still closes', async () => {
  setPhotoRailViewport({ width: 880, height: 760, fontScale: 1, scale: 2 });
  await render(present(rail('right')));
  await fireEvent(modalSensor(), 'geometryChange', { nativeEvent: measured });
  expectCloseOutsideZoom('right');
  const stage = viewStage();
  const native = screen.getByTestId(key + '-close-surface');
  const staleActionOwner = native.props.railActionOwner;
  expect(staleActionOwner).toEqual(expect.any(String));
  const oldPress = native.props.onAction;
  const oldAXEscape = escapeHandler();
  await act(() => oldAXEscape());
  expect(close).toHaveBeenCalledTimes(1);
  const emit = modalSensor().props.onGeometryChange;
  let afterDetachedNative = -1;
  let afterDetachedAX = -1;
  await act(() => {
    emit({ nativeEvent: { windowDetached: measured.windowObservationID } });
    oldPress(packet(staleActionOwner));
    afterDetachedNative = close.mock.calls.length;
    oldAXEscape();
    afterDetachedAX = close.mock.calls.length;
  });
  expect(viewStage()).toBe(stage);
  expect(screen.queryAllByRole('button')).toHaveLength(0);
  expect(screen.queryByTestId(key + '-close-surface')).toBeNull();
  expect(afterDetachedNative).toBe(1);
  await fireEvent(modalSensor(), 'geometryChange', { nativeEvent: measured });
  const reattached = screen.getByTestId(key + '-close-surface');
  expect(reattached.props.railActionOwner).not.toEqual(staleActionOwner);
  await act(() => oldPress(packet(staleActionOwner)));
  expect(close).toHaveBeenCalledTimes(afterDetachedAX);
  await act(() => escapeHandler()());
  expect(close).toHaveBeenCalledTimes(afterDetachedAX + 1);
  expect(afterDetachedAX).toBe(1);
});
