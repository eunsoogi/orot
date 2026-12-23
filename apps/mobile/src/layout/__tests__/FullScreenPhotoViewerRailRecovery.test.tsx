import {
  act,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react-native';
import { reportShortRailMount } from '../../navigation/testSupport/reportShortRailMount';
import {
  close,
  key,
  modalGeometry,
  modalSensor,
  present,
  rail,
  setPhotoRailViewport,
} from '../testSupport/fullScreenPhotoRailFixture';

test('rejected current photo rail restores existing close and delete at a proven lower slot', async () => {
  const remove = jest.fn();
  setPhotoRailViewport({ width: 880, height: 760, fontScale: 1, scale: 2 });
  const view = await render(present(rail('right'), remove));
  try {
    const zoom = screen.getByTestId(key + '-zoom');
    const full = modalGeometry('right');
    const emit = (nativeEvent: object) =>
      fireEvent(modalSensor(), 'geometryChange', { nativeEvent });
    await emit(full);
    await emit({
      ...full,
      viewportBounds: full.windowBounds,
      navigationWidth: 48,
      dockedKeyboardFrame: { x: 440, y: 132, width: 440, height: 628 },
    });
    const native = () => screen.getByTestId(key + '-close-surface');
    expect(native().props.scrollRailPlan.pages).toEqual([
      ['page:close-photo'],
      ['page:delete-photo'],
    ]);
    await reportShortRailMount(native(), true, 1);
    await reportShortRailMount(native(), false, 2);
    const recovery = screen.getByTestId(key + '-controls');
    expect(recovery).toHaveStyle({ position: 'absolute', bottom: 16 });
    const closeButton = within(recovery).getByTestId(key + '-close');
    const deleteButton = within(recovery).getByTestId(key + '-delete');
    expect(closeButton).toHaveStyle({ width: 44, height: 44 });
    expect(deleteButton).toHaveStyle({ width: 44, height: 44 });
    await fireEvent.press(deleteButton);
    expect(remove).toHaveBeenCalledTimes(1);
    const oldClose = closeButton.props.onPress;
    await reportShortRailMount(native(), true, 3);
    expect(screen.getByTestId(key + '-controls')).not.toHaveStyle({
      bottom: 16,
    });
    await act(async () => oldClose());
    expect(close).not.toHaveBeenCalled();
    expect(screen.getByTestId(key + '-zoom')).toBe(zoom);
  } finally {
    await view.unmount();
  }
});
