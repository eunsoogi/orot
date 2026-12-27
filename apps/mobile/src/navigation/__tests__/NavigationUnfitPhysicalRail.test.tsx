import '../../../test-support/mocks/safeArea';
import { act, fireEvent, screen, within } from '@testing-library/react-native';
import { ActionSheetIOS, StyleSheet } from 'react-native';
import { openGeometry } from '../testSupport/navigationOpenGeometry';
import { leftSplitGeometry } from '../testSupport/navigationSplitGeometry';
import {
  attached,
  keyboardBelow,
  mountRailActions,
  ordinary,
  windowID,
} from '../testSupport/physicalRailHarness';

const railID = 'navigation-right-rail';
const moreID = 'navigation-page-action-overflow';
const escapeID = 'navigation-unfit-rail-escape';

afterEach(() => jest.restoreAllMocks());

test.each([
  ['left', leftSplitGeometry, 64],
  ['right', openGeometry, 188],
] as const)(
  'keeps commit and destructive actions reachable when the attached %s rail cannot fit one target',
  async (side, frame, oneTarget) => {
    const h = await mountRailActions();
    const geometry = attached(side, frame);
    const fit = keyboardBelow(frame, oneTarget);
    const unfit = keyboardBelow(frame, oneTarget - 6);
    const menu = jest
      .spyOn(ActionSheetIOS, 'showActionSheetWithOptions')
      .mockImplementation(() => {});
    jest
      .spyOn(ActionSheetIOS, 'dismissActionSheet')
      .mockImplementation(() => {});
    await h.report(geometry);
    await h.report({ ...geometry, dockedKeyboardFrame: fit });
    await h.resizeForKeyboard(fit.height);
    await fireEvent.press(
      within(screen.getByTestId(railID)).getByTestId(moreID),
    );
    const [pre, fromRail] = menu.mock.calls[0]!;

    await h.report({ ...geometry, dockedKeyboardFrame: unfit });
    await h.resizeForKeyboard(unfit.height);
    expect(screen.getByTestId(railID)).toHaveProp('layoutMode', side);
    expect(within(screen.getByTestId(railID)).queryByTestId(moreID)).toBeNull();
    expect(screen.queryByTestId('navigation-top-chrome')).toBeNull();
    expect(screen.queryByTestId('navigation-bottom-single-row')).toBeNull();
    const escape = screen.getByTestId(escapeID);
    const trigger = within(escape).getByTestId(moreID);
    const placement = StyleSheet.flatten(escape.props.style);
    const right = Number(placement.marginLeft) + 44;
    expect(
      frame.windowBounds.height - Number(placement.marginBottom),
    ).toBeLessThanOrEqual(unfit.y);
    if (side === 'left')
      expect(placement.marginLeft).toBeGreaterThanOrEqual(72);
    else expect(right).toBeLessThanOrEqual(frame.windowBounds.width - 72);
    expect(trigger).toHaveStyle({ width: 44, height: 44 });
    expect(screen.getAllByTestId(moreID)).toHaveLength(1);
    await act(() => fromRail(pre.options.indexOf('Delete')));
    expect(h.onDelete).not.toHaveBeenCalled();
    await fireEvent.press(trigger);
    const [fromEscape, choose] = menu.mock.calls[1]!;
    expect(fromEscape.options).toEqual(
      expect.arrayContaining(['Add', 'Save', 'Delete']),
    );
    const deleteIndex = fromEscape.options.indexOf('Delete');
    const busyIndex = fromEscape.options.findIndex(label =>
      label.startsWith('Voice'),
    );
    expect(fromEscape.destructiveButtonIndex).toContain(deleteIndex);
    expect(fromEscape.disabledButtonIndices).toContain(busyIndex);
    await act(() => choose(deleteIndex));
    expect(h.onDelete).toHaveBeenCalledTimes(1);
    expect(h.onSave).not.toHaveBeenCalled();

    await fireEvent.press(trigger);
    const [saveOptions, save] = menu.mock.calls[2]!;
    await act(() => save(saveOptions.options.indexOf('Save')));
    expect(h.onSave).toHaveBeenCalledTimes(1);

    await fireEvent.press(trigger);
    const [old, chooseOld] = menu.mock.calls[3]!;
    await h.report({ windowDetached: windowID });
    await h.report({
      ...ordinary,
      windowObservationID: '74e9d247-3fa8-48b8-b191-b410e8735380',
    });
    await h.resizeForKeyboard(0);
    expect(screen.queryByTestId(escapeID)).toBeNull();
    expect(screen.queryByTestId(railID)).toBeNull();
    expect(screen.getByTestId('navigation-top-chrome')).toBeVisible();
    await act(() => chooseOld(old.options.indexOf('Save')));
    expect(h.onSave).toHaveBeenCalledTimes(1);
  },
);

test('same-window detach retires an escaping callback before a batched rerender', async () => {
  const h = await mountRailActions();
  const geometry = attached('right', openGeometry);
  const keyboard = keyboardBelow(openGeometry, 182);
  const short = { ...geometry, dockedKeyboardFrame: keyboard };
  const menu = jest
    .spyOn(ActionSheetIOS, 'showActionSheetWithOptions')
    .mockImplementation(() => {});
  jest.spyOn(ActionSheetIOS, 'dismissActionSheet').mockImplementation(() => {});
  await h.report(geometry);
  await h.report(short);
  await h.resizeForKeyboard(keyboard.height);
  const trigger = within(screen.getByTestId(escapeID)).getByTestId(moreID);
  await fireEvent.press(trigger);
  const [old, chooseOld] = menu.mock.calls[0]!;
  const sensor = screen.getByTestId('navigation-window-geometry-sensor', {
    includeHiddenElements: true,
  });
  await act(() => {
    // UIKit detaches and reattaches this UUID in one JS turn. The previously
    // displayed tree has not yet repainted when its queued selection arrives.
    sensor.props.onGeometryChange({
      nativeEvent: { windowDetached: windowID },
    });
    chooseOld(old.options.indexOf('Delete'));
    sensor.props.onGeometryChange({ nativeEvent: short });
  });
  expect(h.onDelete).not.toHaveBeenCalled();
  await fireEvent.press(
    within(screen.getByTestId(escapeID)).getByTestId(moreID),
  );
  const [open, choose] = menu.mock.calls[1]!;
  await act(() => choose(open.options.indexOf('Delete')));
  expect(h.onDelete).toHaveBeenCalledTimes(1);
});

test('does not invent a touch target when the rail and safe content are both shorter than a button', async () => {
  const h = await mountRailActions();
  const geometry = attached('right', openGeometry);
  await h.report(geometry);
  const keyboard = keyboardBelow(openGeometry, 30);
  await h.report({ ...geometry, dockedKeyboardFrame: keyboard });
  await h.resizeForKeyboard(keyboard.height);
  expect(screen.getByTestId(railID)).toHaveProp('layoutMode', 'right');
  expect(screen.queryByTestId(moreID)).toBeNull();
  expect(screen.queryByTestId(escapeID)).toBeNull();
  expect(screen.queryByTestId('navigation-top-chrome')).toBeNull();
  expect(screen.queryByTestId('feature-model-commit')).toBeNull();

  await h.report(geometry);
  await h.resizeForKeyboard(0);
  expect(screen.getByTestId('fixture-save')).toBeVisible();
  expect(screen.queryByTestId(escapeID)).toBeNull();
});
