import '../../../test-support/mocks/safeArea';
import {
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react-native';
import { View } from 'react-native';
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
      centeredContent
      cancel={{ id: 'page:close', label: '닫기', testID: 'portrait-close' }}
      confirm={{ id: 'page:save', label: '저장', testID: 'portrait-save' }}
      confirmDisabled
      onCancel={close}
      onConfirm={save}
      dockTestID="portrait-confirm"
      windowTestID="portrait-sheet"
    >
      <View testID="portrait-wheel" style={{ height: 216 }} />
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
  const body = screen.getByTestId('portrait-sheet-body');
  const original = body.props.style;
  const wheel = within(body).getByTestId('portrait-wheel');
  expect(screen.queryByTestId('portrait-confirm-top-lane')).toBeNull();
  expect(screen.getByTestId('portrait-confirm')).toBeVisible();
  await fireEvent(backdrop, 'geometryChange', {
    nativeEvent: { ...nativeEvent, hingeObservationPending: true },
  });
  expect(screen.queryByTestId('portrait-confirm-top-lane')).toBeNull();
  expect(screen.getAllByTestId('portrait-close')).toHaveLength(1);
  await fireEvent(backdrop, 'geometryChange', { nativeEvent });
  await fireEvent(body, 'layout', {
    nativeEvent: { layout: { x: 0, y: 0, width: 765, height: 843 } },
  });
  expect(screen.queryByTestId('portrait-confirm-top-lane')).toBeNull();
  await fireEvent(
    screen.getByTestId('portrait-sheet-centered-content'),
    'layout',
    {
      nativeEvent: { layout: { x: 0, y: 0, width: 765, height: 216 } },
    },
  );
  const overlay = screen.getByTestId('portrait-confirm-top-lane');
  expect(within(body).getByTestId('portrait-wheel')).toBe(wheel);
  expect(overlay).toHaveStyle({ position: 'absolute' });
  expect(overlay).toHaveProp('pointerEvents', 'box-none');
  expect(body.props.style).toEqual(original);
  expect(body).not.toHaveStyle({ paddingTop: 44, overflow: 'hidden' });
  expect(within(body).queryByTestId('portrait-close')).toBeNull();
  const lane = within(overlay);
  const closeAction = lane.getByTestId('portrait-close');
  const saveAction = lane.getByTestId('portrait-save');
  expect(saveAction).toBeDisabled();
  await fireEvent.press(closeAction);
  expect(close).toHaveBeenCalledTimes(1);
  expect(save).not.toHaveBeenCalled();
});
