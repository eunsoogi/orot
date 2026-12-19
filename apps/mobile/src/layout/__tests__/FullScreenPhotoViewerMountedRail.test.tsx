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
