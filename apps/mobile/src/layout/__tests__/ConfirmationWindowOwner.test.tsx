import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { View } from 'react-native';
import { ConfirmActionSheetSurface } from '../ConfirmActionSheetSurface';
import {
  geometryID,
  modalGeometry,
} from '../testSupport/fullScreenPhotoRailFixture';

const sheet = (onConfirm: () => void) => (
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
    confirmDisabled={false}
    onCancel={jest.fn()}
    onConfirm={onConfirm}
    dockTestID="preview-actions"
    windowTestID="preview-sheet"
  >
    <View testID="stable-body" />
  </ConfirmActionSheetSurface>
);

test.each([false, true])(
  'a queued confirm cannot cross a UIWindow (batched detach and attach: %s)',
  async batch => {
    const before = jest.fn();
    const after = jest.fn();
    const tree = await render(sheet(before));
    const sensor = () =>
      screen.getByTestId(geometryID, { includeHiddenElements: true });
    const dock = () => screen.getByTestId('preview-actions');
    const report = (nativeEvent: object) =>
      fireEvent(sensor(), 'geometryChange', { nativeEvent });
    const geometry = modalGeometry('right');
    const oldWindow = '3c06b647-4010-4b87-8665-9dce64fff779';
    await report({ ...geometry, windowObservationID: oldWindow });
    const stale = {
      id: 'page:keep-preview',
      railActionOwner: dock().props.railActionOwner,
    };
    expect(stale.railActionOwner).toEqual(expect.any(String));
    // A geometry receipt refresh does not replace this already mounted owner.
    await report({
      ...geometry,
      windowObservationID: oldWindow,
      attachedRailReceipt: 'e588d60e-737a-4d4f-998d-f68de4288e2e',
    });
    expect(dock()).toHaveProp('railActionOwner', stale.railActionOwner);
    const next = {
      ...geometry,
      windowObservationID: '91478e57-3c8f-47e3-9494-6fbd04a09061',
      attachedRailReceipt: '8e6a9299-a40e-415a-bf6d-f72d2ef7034c',
    };
    if (batch) {
      await tree.rerender(sheet(after));
      const emit = sensor().props.onGeometryChange;
      await act(() => {
        emit({ nativeEvent: { windowDetached: oldWindow } });
        emit({ nativeEvent: next });
      });
    } else {
      const queued = dock().props.onAction;
      await act(async () => {
        sensor().props.onGeometryChange({
          nativeEvent: { windowDetached: oldWindow },
        });
        queued({ nativeEvent: stale });
      });
      expect(before).not.toHaveBeenCalled();
      expect(screen.queryByTestId('preview-actions')).toBeNull();
      expect(screen.queryByTestId('preview-actions-top-lane')).toBeNull();
      expect(screen.queryByTestId('preview-keep')).toBeNull();
      await tree.rerender(sheet(after));
      await report(next);
    }
    expect(dock()).toHaveProp('layoutMode', 'right');
    expect(dock().props.railActionOwner).not.toBe(stale.railActionOwner);
    await fireEvent(dock(), 'action', { nativeEvent: stale });
    expect(before).not.toHaveBeenCalled();
    expect(after).not.toHaveBeenCalled();
    await fireEvent(dock(), 'action', {
      nativeEvent: { ...stale, railActionOwner: dock().props.railActionOwner },
    });
    expect(after).toHaveBeenCalledTimes(1);

    await report({ ...geometry, windowObservationID: oldWindow });
    expect(dock().props.railActionOwner).not.toBe(stale.railActionOwner);
    await fireEvent(dock(), 'action', { nativeEvent: stale });
    expect(after).toHaveBeenCalledTimes(1);
  },
);

test('a detached direct compact dock cannot forward its queued action to the next window', async () => {
  const before = jest.fn();
  const after = jest.fn();
  const view = await render(sheet(before));
  const sensor = () =>
    screen.getByTestId(geometryID, { includeHiddenElements: true });
  const compact = {
    ...modalGeometry('right'),
    hasHinge: false,
    navigationSide: undefined,
    navigationWidth: undefined,
    navigationFrame: undefined,
    attachedRailReceipt: undefined,
  };
  const report = (nativeEvent: object) =>
    fireEvent(sensor(), 'geometryChange', { nativeEvent });
  const packet = { nativeEvent: { id: 'page:keep-preview' } };
  await report({ ...compact, windowObservationID: trackedWindow });
  const dock = screen.getByTestId('preview-actions');
  expect(dock).toHaveProp('layoutMode', 'bottom');
  const oldPress = dock.props.onAction;
  await act(() => {
    sensor().props.onGeometryChange({
      nativeEvent: { windowDetached: trackedWindow },
    });
    oldPress(packet);
  });
  expect(before).not.toHaveBeenCalled();
  expect(screen.queryByTestId('preview-actions')).toBeNull();
  await view.rerender(sheet(after));
  await report({ ...compact, windowObservationID: intermediateWindow });
  await act(() => oldPress(packet));
  expect(after).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByTestId('preview-keep'));
  expect(after).toHaveBeenCalledTimes(1);
});

const trackedWindow = '3c06b647-4010-4b87-8665-9dce64fff779';
const intermediateWindow = '91478e57-3c8f-47e3-9494-6fbd04a09061';

async function mountWindowAuthority() {
  const confirm = jest.fn();
  await render(sheet(confirm));
  const sensor = screen.getByTestId(geometryID, {
    includeHiddenElements: true,
  });
  const emit = sensor.props.onGeometryChange;
  const geometry = modalGeometry('right');
  const reading = (windowObservationID: string) => ({
    ...geometry,
    windowObservationID,
  });
  await act(() => emit({ nativeEvent: reading(trackedWindow) }));
  const dock = () => screen.getByTestId('preview-actions');
  const stale = {
    id: 'page:keep-preview',
    railActionOwner: dock().props.railActionOwner,
  };
  const dispatch = dock().props.onAction;
  const currentPacket = () => ({
    ...stale,
    railActionOwner: dock().props.railActionOwner,
  });
  return {
    confirm,
    reading,
    emit,
    geometry,
    dock,
    stale,
    dispatch,
    currentPacket,
  };
}

test.each([false, true])(
  'ends batched rail authority even when React next paints the original UIWindow (intermediate window: %s)',
  async intermediate => {
    const { confirm, reading, emit, dock, stale, currentPacket } =
      await mountWindowAuthority();
    await act(() => {
      emit({ nativeEvent: { windowDetached: trackedWindow } });
      if (intermediate) {
        emit({ nativeEvent: reading(intermediateWindow) });
        emit({ nativeEvent: { windowDetached: intermediateWindow } });
      }
      emit({ nativeEvent: reading(trackedWindow) });
    });
    expect(dock()).toHaveProp('layoutMode', 'right');
    expect(dock().props.railActionOwner).not.toBe(stale.railActionOwner);
    await fireEvent(dock(), 'action', { nativeEvent: stale });
    expect(confirm).not.toHaveBeenCalled();
    await fireEvent(dock(), 'action', { nativeEvent: currentPacket() });
    expect(confirm).toHaveBeenCalledTimes(1);
  },
);

test('rejects a queued rail event before the new attached window has committed in React', async () => {
  const { confirm, reading, emit, dock, stale, dispatch, currentPacket } =
    await mountWindowAuthority();
  await act(() => {
    emit({ nativeEvent: { windowDetached: trackedWindow } });
    emit({ nativeEvent: reading(intermediateWindow) });
    expect(dock()).toHaveProp('railActionOwner', stale.railActionOwner);
    dispatch({ nativeEvent: stale });
    expect(confirm).not.toHaveBeenCalled();
  });
  await fireEvent(dock(), 'action', { nativeEvent: currentPacket() });
  expect(confirm).toHaveBeenCalledTimes(1);
});

test('an unrelated detach and same-window frame refresh do not retire the active confirmation', async () => {
  const { confirm, reading, emit, dock, stale, dispatch } =
    await mountWindowAuthority();
  await act(() => {
    emit({ nativeEvent: { windowDetached: intermediateWindow } });
    emit({
      nativeEvent: {
        ...reading(trackedWindow),
        attachedRailReceipt: 'ebc8adc0-b208-4047-8e7a-430aa71f4807',
      },
    });
    dispatch({ nativeEvent: stale });
  });
  expect(confirm).toHaveBeenCalledTimes(1);
  expect(dock()).toHaveProp('railActionOwner', stale.railActionOwner);
});
