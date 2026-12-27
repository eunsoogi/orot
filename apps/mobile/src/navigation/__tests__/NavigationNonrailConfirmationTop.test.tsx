import '../../../test-support/mocks/safeArea';
import {
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react-native';
import { StyleSheet } from 'react-native';
import { ConfirmActionSheetSurface } from '../../layout/ConfirmActionSheetSurface';

jest.mock('../NavigationGlassSurface', () => ({
  NavigationGlassSurface: jest.requireActual(
    '../NavigationGlassFallbackSurface',
  ).NavigationGlassFallbackSurface,
}));

test('nonrail confirmation actions float outside the unchanged full-height body and keep their authority', async () => {
  const close = jest.fn();
  const save = jest.fn();
  await render(
    <ConfirmActionSheetSurface
      cancel={{ id: 'page:close', label: '닫기', testID: 'portrait-close' }}
      confirm={{ id: 'page:save', label: '저장', testID: 'portrait-save' }}
      confirmDisabled
      onCancel={close}
      onConfirm={save}
      dockTestID="portrait-confirm"
      windowTestID="portrait-sheet"
    >
      {null}
    </ConfirmActionSheetSurface>,
  );
  const backdrop = screen.getByTestId('navigation-window-geometry-sensor', {
    includeHiddenElements: true,
  });
  const nativeEvent = {
    windowBounds: { x: 0, y: 0, width: 765, height: 936 },
    safeAreaInsets: { top: 59, right: 0, bottom: 34, left: 0 },
    reservedRegionsSupported: true,
    reservedRegions: [],
    hasHinge: true,
    navigationSide: 'bottom',
  };
  const initial = screen.getByTestId('portrait-confirm-top-lane');
  await fireEvent(backdrop, 'geometryChange', {
    nativeEvent: { ...nativeEvent, hingeObservationPending: true },
  });
  expect(screen.getByTestId('portrait-confirm-top-lane')).toBe(initial);
  expect(screen.getAllByTestId('portrait-close')).toHaveLength(1);
  await fireEvent(backdrop, 'geometryChange', { nativeEvent });
  const overlay = screen.getByTestId('portrait-confirm-top-lane');
  expect(overlay).toBe(initial);
  const body = screen.getByTestId('portrait-sheet-body');
  expect(overlay).toHaveStyle({ position: 'absolute' });
  expect(overlay).toHaveProp('pointerEvents', 'box-none');
  expect(overlay).toHaveStyle({ right: 20 });
  // Nothing above the body: it keeps the whole height under the buttons.
  expect(body).toHaveStyle({ flex: 1 });
  expect(StyleSheet.flatten(body.props.style)).not.toHaveProperty('paddingTop');
  expect(StyleSheet.flatten(body.props.style)).not.toHaveProperty('overflow');
  expect(within(body).queryByTestId('portrait-close')).toBeNull();
  const lane = within(overlay);
  const closeAction = lane.getByTestId('portrait-close');
  const saveAction = lane.getByTestId('portrait-save');
  expect(saveAction).toBeDisabled();
  await fireEvent.press(closeAction);
  expect(close).toHaveBeenCalledTimes(1);
  expect(save).not.toHaveBeenCalled();
});
