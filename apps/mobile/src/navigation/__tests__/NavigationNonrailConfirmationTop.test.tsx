import '../../../test-support/mocks/safeArea';
import {
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react-native';
import { ConfirmActionSheetSurface } from '../../layout/ConfirmActionSheetSurface';

jest.mock('../NavigationGlassSurface', () => ({
  NavigationGlassSurface: jest.requireActual(
    '../NavigationGlassFallbackSurface',
  ).NavigationGlassFallbackSurface,
}));

test('nonrail confirmation actions share a separated top lane and keep their authority', async () => {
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
  await fireEvent(
    screen.getByTestId('navigation-window-geometry-sensor', {
      includeHiddenElements: true,
    }),
    'geometryChange',
    {
      nativeEvent: {
        windowBounds: { x: 0, y: 0, width: 765, height: 936 },
        safeAreaInsets: { top: 59, right: 0, bottom: 34, left: 0 },
        reservedRegionsSupported: true,
        reservedRegions: [],
        hasHinge: true,
        navigationSide: 'bottom',
      },
    },
  );
  const lane = within(screen.getByTestId('portrait-confirm-top-lane'));
  const closeAction = lane.getByTestId('portrait-close');
  const saveAction = lane.getByTestId('portrait-save');
  expect(saveAction).toBeDisabled();
  await fireEvent.press(closeAction);
  expect(close).toHaveBeenCalledTimes(1);
  expect(save).not.toHaveBeenCalled();
});
