import '../../../test-support/mocks/safeArea';
import {
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react-native';
import { View } from 'react-native';
import { ConfirmActionSheetSurface } from '../ConfirmActionSheetSurface';
import {
  geometryID,
  modalGeometry,
} from '../testSupport/fullScreenPhotoRailFixture';

async function showCenteredWheel() {
  const close = jest.fn();
  const save = jest.fn();
  await render(
    <ConfirmActionSheetSurface
      centeredContent
      cancel={{ id: 'page:close', label: '닫기', testID: 'centered-close' }}
      confirm={{ id: 'page:save', label: '저장', testID: 'centered-save' }}
      confirmDisabled
      onCancel={close}
      onConfirm={save}
      dockTestID="centered-actions"
      windowTestID="centered-sheet"
    >
      <View testID="centered-wheel" style={{ height: 216 }} />
    </ConfirmActionSheetSurface>,
  );
  const body = screen.getByTestId('centered-sheet-body');
  const content = screen.getByTestId('centered-sheet-centered-content');
  const top = () => screen.queryByTestId('centered-actions-top-lane');
  const layout = (node: typeof body, width: number, height: number) =>
    fireEvent(node, 'layout', {
      nativeEvent: { layout: { x: 0, y: 0, width, height } },
    });
  return { body, content, top, layout, close, save };
}

test('a centered modal lets its existing empty band host the targets without adding top space', async () => {
  const { body, content, top, layout, close, save } = await showCenteredWheel();
  const overlay = top()!;
  const wheel = within(content).getByTestId('centered-wheel');
  expect(body).toHaveStyle({ paddingTop: 44, overflow: 'hidden' });
  await layout(body, 400, 312);
  // No guessed clearance while the intrinsic content has not yet laid out.
  expect(body).toHaveStyle({ paddingTop: 44, overflow: 'hidden' });
  await layout(content, 400, 216);
  expect(body).not.toHaveStyle({ paddingTop: 44 });
  expect(top()).toBe(overlay);
  expect(overlay).toHaveStyle({ position: 'absolute' });
  expect(overlay).toHaveProp('pointerEvents', 'box-none');
  expect(within(content).getByTestId('centered-wheel')).toBe(wheel);
  expect(within(body).queryByTestId('centered-close')).toBeNull();
  expect(within(overlay).getByTestId('centered-save')).toBeDisabled();
  await fireEvent.press(within(overlay).getByTestId('centered-close'));
  expect(close).toHaveBeenCalledTimes(1);
  expect(save).not.toHaveBeenCalled();

  // A keyboard/reflow can make the same window too short; old measurements
  // from a different content width do not prove the new placement either.
  await layout(body, 400, 311);
  expect(body).toHaveStyle({ paddingTop: 44 });
  await layout(body, 420, 400);
  expect(body).toHaveStyle({ paddingTop: 44 });
  await layout(content, 420, 216);
  expect(body).not.toHaveStyle({ paddingTop: 44 });
  await layout(content, 420, 0);
  expect(body).toHaveStyle({ paddingTop: 44 });
  expect(top()).toBe(overlay);
});

test.each(['left', 'right'] as const)(
  'a spacious centered body still keeps the actions on the measured %s rail',
  async side => {
    const { body, content, top, layout } = await showCenteredWheel();
    await layout(body, 400, 550);
    await layout(content, 400, 216);
    expect(top()).toBeVisible();
    await fireEvent(
      screen.getByTestId(geometryID, { includeHiddenElements: true }),
      'geometryChange',
      { nativeEvent: modalGeometry(side) },
    );
    expect(top()).toBeNull();
    expect(screen.getByTestId('centered-actions')).toHaveProp(
      'layoutMode',
      side,
    );
    expect(screen.getAllByTestId('centered-close')).toHaveLength(1);
    expect(body).not.toHaveStyle({ paddingTop: 44 });
  },
);
