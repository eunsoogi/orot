import {
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react-native';
import { View } from 'react-native';
import { ConfirmActionSheetSurface } from '../ConfirmActionSheetSurface';
import {
  close,
  expectCloseOutsideZoom,
  geometryID,
  modalGeometry,
  modalSensor,
  present,
  rail,
  setPhotoRailViewport,
} from '../testSupport/fullScreenPhotoRailFixture';

const dock = () => screen.getByTestId('preview-actions');
const top = () => screen.queryByTestId('preview-actions-top-lane');

function keyboardClip(
  side: 'left' | 'right',
  omitFrame: boolean,
  height = 132,
) {
  const full = {
    ...modalGeometry(side),
    windowObservationID: '22486980-d496-40a3-86e8-4cfe1674a462',
  };
  return {
    full,
    clipped: {
      ...full,
      viewportBounds: { ...full.windowBounds, height },
      dockedKeyboardFrame: {
        x: 0,
        y: height,
        width: 880,
        height: 760 - height,
      },
      navigationFrame: omitFrame
        ? undefined
        : { ...full.navigationFrame!, height: 48 },
      attachedRailReceipt: omitFrame
        ? undefined
        : '25f3a6d0-63fe-4e84-89ae-c31caf275da5',
    },
  };
}

async function mountConfirmation(
  side: 'left' | 'right',
  omitFrame: boolean,
  height?: number,
) {
  const cancel = jest.fn();
  const confirm = jest.fn();
  await render(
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
      onCancel={cancel}
      onConfirm={confirm}
      dockTestID="preview-actions"
      windowTestID="preview-sheet"
    >
      <View testID="preview-content" />
    </ConfirmActionSheetSurface>,
  );
  const report = (nativeEvent: object) =>
    fireEvent(
      screen.getByTestId(geometryID, { includeHiddenElements: true }),
      'geometryChange',
      { nativeEvent },
    );
  const { full, clipped } = keyboardClip(side, omitFrame, height);
  await report(full);
  expect(dock()).toHaveProp('layoutMode', side);
  await report(clipped);
  expect(dock()).toHaveProp('layoutMode', side);
  expect(top()).toBeNull();
  return { full, clipped, report, cancel, confirm };
}

test.each([
  ['left', false],
  ['right', false],
  ['left', true],
  ['right', true],
] as const)(
  'keeps the %s confirmation rail through keyboard release (omitted frame: %s)',
  async (side, omitFrame) => {
    const { full, clipped, report, cancel, confirm } = await mountConfirmation(
      side,
      omitFrame,
    );
    const release = { ...clipped, dockedKeyboardFrame: undefined };
    await report(release);
    expect(top()).toBeNull();
    expect(dock()).toHaveProp('layoutMode', side);
    // A hide event cannot make the still-clipped part of the sheet tappable.
    expect(dock()).toHaveProp('railAvailableHeight', 132);
    expect(cancel).not.toHaveBeenCalled();
    expect(confirm).not.toHaveBeenCalled();
    await report({ ...release, viewportBounds: full.windowBounds });
    expect(top()).toBeNull();
    expect(dock()).toHaveProp('layoutMode', side);
    expect(dock()).toHaveProp('railAvailableHeight', 760);
    await report(full);
    await fireEvent.press(screen.getByTestId('preview-cancel'));
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(confirm).not.toHaveBeenCalled();
  },
);

test('one omitted read does not retire a real short contour during the same keyboard clip', async () => {
  const { clipped, report } = await mountConfirmation('right', false);
  await report({
    ...clipped,
    navigationFrame: undefined,
    attachedRailReceipt: undefined,
  });
  await report({ ...clipped, dockedKeyboardFrame: undefined });
  expect(top()).toBeNull();
  expect(dock()).toHaveProp('layoutMode', 'right');
});

test.each([
  [
    'replaces the native window',
    { windowObservationID: '3cd43aa2-8df7-4a2b-b997-58a0f5c95878' },
  ],
  [
    'moves the same-sized contour',
    { navigationFrame: { x: 815, y: 42, width: 48, height: 48 } },
  ],
  [
    'claims a different contour receipt',
    { attachedRailReceipt: 'd9b7c503-28fc-43fd-85d4-6ca5c9871793' },
  ],
  [
    'shows a new app-sized top region',
    { systemTopBarFrame: { x: 0, y: 0, width: 880, height: 28 } },
  ],
  ['explicitly has no hinge', { hasHinge: false }],
  [
    'shows a different viewport',
    { viewportBounds: { x: 0, y: 0, width: 880, height: 145 } },
  ],
] as const)('does not inherit the rail if a reading %s', async (_, changed) => {
  const { clipped, report, cancel, confirm } = await mountConfirmation(
    'right',
    false,
  );
  const stale = dock().props.onAction;
  const owner = dock().props.railActionOwner;
  await report({ ...clipped, dockedKeyboardFrame: undefined, ...changed });
  // A retired physical axis cannot lend a top slot to this titleless body.
  // Return to its existing unique compact dock, never inherit the old portal.
  expect(top()).toBeNull();
  expect(dock()).toHaveProp('layoutMode', 'bottom');
  expect(dock().props.railActionOwner).toBeUndefined();
  stale({ nativeEvent: { id: 'page:keep-preview', railActionOwner: owner } });
  expect(confirm).not.toHaveBeenCalled();
  await fireEvent.press(within(dock()).getByTestId('preview-keep'));
  expect(confirm).toHaveBeenCalledTimes(1);
  expect(cancel).not.toHaveBeenCalled();
});

test.each(['left', 'right'] as const)(
  'a fullscreen photo keeps its proven %s axis during a vertical-only clip',
  async side => {
    setPhotoRailViewport({ width: 880, height: 760, fontScale: 1, scale: 2 });
    await render(present(rail(side)));
    const { full, clipped } = keyboardClip(side, false);
    const report = (nativeEvent: object) =>
      fireEvent(modalSensor(), 'geometryChange', { nativeEvent });
    // A clipped fullscreen sheet cannot bootstrap its own rail.
    await report(clipped);
    expectCloseOutsideZoom('top');
    await report(full);
    expectCloseOutsideZoom(side);
    await report(clipped);
    expectCloseOutsideZoom(side);
    await report({ ...clipped, dockedKeyboardFrame: undefined });
    expectCloseOutsideZoom(side);
    await fireEvent.press(expectCloseOutsideZoom(side));
    expect(close).toHaveBeenCalledTimes(1);
  },
);

test('a still-owned clip below the safe target never duplicates actions on top and can dismiss accessibly', async () => {
  const { clipped, report, cancel, confirm } = await mountConfirmation(
    'right',
    true,
    46,
  );
  await report({ ...clipped, dockedKeyboardFrame: undefined });
  expect(top()).toBeNull();
  expect(dock()).toHaveProp('layoutMode', 'right');
  expect(dock()).toHaveProp('railAvailableHeight', 46);
  expect(dock()).toHaveProp('actions', []);
  expect(screen.queryByTestId('preview-keep')).toBeNull();
  await fireEvent(screen.getByTestId('preview-sheet'), 'accessibilityEscape');
  expect(cancel).toHaveBeenCalledTimes(1);
  expect(confirm).not.toHaveBeenCalled();
});
