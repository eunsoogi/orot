import '../../../test-support/mocks/safeArea';
import { act, fireEvent, screen, within } from '@testing-library/react-native';
import { ActionSheetIOS, I18nManager, StyleSheet } from 'react-native';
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
    jest.replaceProperty(I18nManager, 'isRTL', true);
    const h = await mountRailActions();
    const geometry = attached(side, frame);
    const fit = keyboardBelow(frame, oneTarget);
    const unfit = keyboardBelow(frame, oneTarget - 6);
    const menu = jest.spyOn(ActionSheetIOS, 'showActionSheetWithOptions');
    await h.report(geometry);
    await h.report({ ...geometry, dockedKeyboardFrame: fit });
    await h.resizeForKeyboard(fit.height);
    const direct = screen.getByTestId(railID);
    expect(direct.props.scrollRailPlan.pages).toContainEqual(['page:delete']);
    expect(within(direct).queryByTestId(moreID)).toBeNull();
    const prior = direct.props.onAction;
    const railOwner = direct.props.railActionOwner;

    await h.report({ ...geometry, dockedKeyboardFrame: unfit });
    await h.resizeForKeyboard(unfit.height);
    expect(screen.getByTestId(railID)).toHaveProp('layoutMode', side);
    expect(within(screen.getByTestId(railID)).queryByTestId(moreID)).toBeNull();
    expect(screen.queryByTestId('navigation-top-chrome')).toBeNull();
    expect(screen.queryByTestId('navigation-bottom-single-row')).toBeNull();
    const escape = screen.getByTestId(escapeID);
    const trigger = within(escape).getByTestId('fixture-add');
    const placement = StyleSheet.flatten(escape.props.style);
    expect(placement.direction).toBe('ltr');
    const right = Number(placement.marginStart) + 44;
    expect(
      frame.windowBounds.height - Number(placement.marginBottom),
    ).toBeLessThanOrEqual(unfit.y);
    if (side === 'left')
      expect(placement.marginStart).toBeGreaterThanOrEqual(72);
    else expect(right).toBeLessThanOrEqual(frame.windowBounds.width - 72);
    expect(trigger).toHaveStyle({ width: 44, height: 44 });
    expect(screen.queryByTestId(moreID)).toBeNull();
    await act(() =>
      prior({ nativeEvent: { id: 'page:delete', railActionOwner: railOwner } }),
    );
    expect(h.onDelete).not.toHaveBeenCalled();
    const pager = within(escape).getByTestId('navigation-unfit-rail-actions');
    const move = (page: number) =>
      fireEvent.scroll(pager, {
        nativeEvent: { contentOffset: { x: page * 44, y: 0 } },
      });
    await move(2);
    const deleteButton = within(escape).getByTestId('fixture-delete');
    expect(deleteButton).toHaveStyle({ width: 44, height: 44 });
    await fireEvent.press(deleteButton);
    expect(h.onDelete).toHaveBeenCalledTimes(1);
    await move(3);
    expect(within(escape).getByTestId('fixture-voice')).toBeDisabled();
    await fireEvent.press(within(escape).getByTestId('fixture-voice'));
    expect(h.onVoice).not.toHaveBeenCalled();
    await move(1);
    const save = within(escape).getByTestId('fixture-save');
    await fireEvent.press(save);
    expect(h.onSave).toHaveBeenCalledTimes(1);
    expect(menu).not.toHaveBeenCalled();
    const retired = save.props.onGlassIconPress ?? save.props.onPress;
    await h.report({ windowDetached: windowID });
    await h.report({
      ...ordinary,
      windowObservationID: '74e9d247-3fa8-48b8-b191-b410e8735380',
    });
    await h.resizeForKeyboard(0);
    expect(screen.queryByTestId(escapeID)).toBeNull();
    expect(screen.queryByTestId(railID)).toBeNull();
    // The current no-rail owner is the common floating top host.
    expect(screen.getByTestId('navigation-top-chrome')).toBeVisible();
    expect(screen.getByTestId('fixture-save')).toBeVisible();
    await act(() => retired());
    expect(h.onSave).toHaveBeenCalledTimes(1);
  },
);

test('same-window detach retires an escaping callback before a batched rerender', async () => {
  const h = await mountRailActions();
  const geometry = attached('right', openGeometry);
  const keyboard = keyboardBelow(openGeometry, 182);
  const short = { ...geometry, dockedKeyboardFrame: keyboard };
  await h.report(geometry);
  await h.report(short);
  await h.resizeForKeyboard(keyboard.height);
  const escape = within(screen.getByTestId(escapeID));
  const scroll = () =>
    fireEvent.scroll(escape.getByTestId('navigation-unfit-rail-actions'), {
      nativeEvent: { contentOffset: { x: 88, y: 0 } },
    });
  await scroll();
  const button = escape.getByTestId('fixture-delete');
  const retired = button.props.onGlassIconPress ?? button.props.onPress;
  const sensor = screen.getByTestId('navigation-window-geometry-sensor', {
    includeHiddenElements: true,
  });
  await act(() => {
    // UIKit detaches and reattaches this UUID in one JS turn. The previously
    // displayed tree has not yet repainted when its queued selection arrives.
    sensor.props.onGeometryChange({
      nativeEvent: { windowDetached: windowID },
    });
    retired();
    sensor.props.onGeometryChange({ nativeEvent: short });
  });
  expect(h.onDelete).not.toHaveBeenCalled();
  const current = within(screen.getByTestId(escapeID));
  await fireEvent.scroll(current.getByTestId('navigation-unfit-rail-actions'), {
    nativeEvent: { contentOffset: { x: 88, y: 0 } },
  });
  await fireEvent.press(current.getByTestId('fixture-delete'));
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
