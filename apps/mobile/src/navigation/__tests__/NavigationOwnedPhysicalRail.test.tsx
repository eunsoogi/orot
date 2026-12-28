import '../../../test-support/mocks/safeArea';
import { fireEvent, screen, within } from '@testing-library/react-native';
import { reportShortRailMount } from '../testSupport/reportShortRailMount';
import { ActionSheetIOS } from 'react-native';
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
const actionSurfaceID = 'navigation-page-action-surface';
const topID = 'navigation-top-chrome';
const moreID = 'navigation-page-action-overflow';

test.each([
  ['left', leftSplitGeometry, 64],
  ['right', openGeometry, 188],
] as const)(
  'keeps every registered %s rail action in its own sidebar through keyboard squeeze',
  async (side, payload, keyboardTop) => {
    const show = jest
      .spyOn(ActionSheetIOS, 'showActionSheetWithOptions')
      .mockImplementation(() => {});
    const h = await mountRailActions();
    const measured = attached(side, payload);
    const occlusion = keyboardBelow(payload, keyboardTop);
    try {
      await h.report(measured);
      expect(screen.getByTestId(railID)).toHaveProp('layoutMode', side);
      expect(screen.getByTestId(actionSurfaceID)).toHaveProp(
        'layoutMode',
        side,
      );
      expect(
        within(screen.getByTestId(actionSurfaceID)).getByTestId('fixture-save'),
      ).toBeVisible();
      expect(screen.queryByTestId(topID)).toBeNull();

      await h.report({ ...measured, dockedKeyboardFrame: occlusion });
      await h.resizeForKeyboard(occlusion.height);

      const rail = screen.getByTestId(railID);
      expect(rail).toHaveProp('layoutMode', side);
      expect(rail).toHaveProp('railAvailableHeight', keyboardTop);
      expect(screen.queryByTestId(topID)).toBeNull();
      expect(screen.queryByTestId('feature-model-commit')).toBeNull();
      expect(screen.queryByTestId('navigation-bottom-single-row')).toBeNull();
      expect(within(rail).queryByTestId(moreID)).toBeNull();
      expect(rail.props.scrollRailPlan.pages).toContainEqual(['page:voice']);
      await reportShortRailMount(rail, true, 1);
      const dispatch = (id: string) =>
        fireEvent(rail, 'action', {
          nativeEvent: { id, railActionOwner: rail.props.railActionOwner },
        });
      await dispatch('page:voice');
      expect(h.onVoice).not.toHaveBeenCalled();
      await dispatch('page:save');
      expect(h.onSave).toHaveBeenCalledTimes(1);
      expect(h.onAdd).not.toHaveBeenCalled();
      expect(h.onDelete).not.toHaveBeenCalled();
      expect(show).not.toHaveBeenCalled();
      await fireEvent.press(
        within(screen.getByTestId('navigation-floating-settings')).getByTestId(
          'fixture-settings',
        ),
      );
      expect(h.onSettings).toHaveBeenCalledTimes(1);

      const smaller = keyboardBelow(payload, keyboardTop - 6);
      await h.report({ ...measured, dockedKeyboardFrame: smaller });
      await h.resizeForKeyboard(smaller.height);
      expect(screen.getByTestId(railID)).toHaveProp('layoutMode', side);
      // Only below a complete 44pt target may the measured independent
      // safe-slot pager take over; it never changes the side owner.
      expect(
        within(screen.getByTestId(railID)).queryByTestId(moreID),
      ).toBeNull();
      const escape = screen.getByTestId('navigation-unfit-rail-escape');
      expect(within(escape).getByTestId('fixture-add')).toBeVisible();
      expect(screen.queryByTestId(moreID)).toBeNull();
      expect(screen.queryByTestId(topID)).toBeNull();
      expect(screen.queryByTestId('feature-model-commit')).toBeNull();

      await h.report(measured);
      await h.resizeForKeyboard(0);
      expect(screen.getByTestId(actionSurfaceID)).toHaveProp(
        'layoutMode',
        side,
      );
      await fireEvent.press(
        within(screen.getByTestId(actionSurfaceID)).getByTestId('fixture-add'),
      );
      expect(h.onAdd).toHaveBeenCalledTimes(1);
    } finally {
      show.mockRestore();
    }
  },
);

test('does not infer a portrait rail from a new singleton, while compact controls float when no rail exists', async () => {
  const h = await mountRailActions(false);
  const folded = {
    ...ordinary,
    safeAreaInsets: { top: 34, right: 0, bottom: 16, left: 0 },
  };
  const singleton = {
    ...attached('right', folded),
    navigationFrame: { x: 330, y: 140, width: 48, height: 48 },
  };
  await h.report(singleton);
  expect(screen.queryByTestId(railID)).toBeNull();
  expect(
    within(screen.getByTestId(topID)).getByTestId('fixture-add'),
  ).toBeTruthy();

  await h.report(ordinary);
  expect(screen.queryByTestId(railID)).toBeNull();
  await fireEvent.press(
    within(screen.getByTestId(topID)).getByTestId('fixture-add'),
  );
  expect(h.onAdd).toHaveBeenCalledTimes(1);
});

test('same attached portrait rail keeps ownership when UIKit reports the one-button contour, not when detached', async () => {
  const h = await mountRailActions();
  const folded = {
    ...ordinary,
    windowBounds: { ...ordinary.windowBounds, width: 430 },
  };
  const measured = attached('right', folded);
  const occlusion = keyboardBelow(folded, 166);
  const singleton = {
    ...measured,
    attachedRailReceipt: 'a13f06e4-a066-45a9-a2ad-72c11a98ecdb',
    dockedKeyboardFrame: occlusion,
    navigationFrame: { ...measured.navigationFrame, y: 76, height: 48 },
  };
  await h.report(measured);
  await h.measureViewport(
    folded.windowBounds.width,
    folded.windowBounds.height,
  );
  expect(screen.getByTestId(actionSurfaceID)).toHaveProp('layoutMode', 'right');
  await h.resizeForKeyboard(occlusion.height);
  await h.report(singleton);
  expect(screen.getByTestId(railID)).toHaveProp('layoutMode', 'right');
  expect(within(screen.getByTestId(railID)).queryByTestId(moreID)).toBeNull();
  expect(
    screen.getByTestId(railID).props.scrollRailPlan.pages.flat(),
  ).toContain('page:save');
  expect(screen.queryByTestId(topID)).toBeNull();

  // The native publisher may temporarily omit the mounted frame.
  await h.report({
    ...singleton,
    navigationFrame: undefined,
    navigationSide: undefined,
    navigationWidth: undefined,
    attachedRailReceipt: undefined,
    safeAreaInsets: { ...folded.safeAreaInsets, top: 71 },
  });
  expect(within(screen.getByTestId(railID)).queryByTestId(moreID)).toBeNull();
  expect(
    screen.getByTestId(railID).props.scrollRailPlan.pages.flat(),
  ).toContain('page:save');

  expect(screen.getByTestId(railID)).toHaveProp('railTopInset', 75);
  await h.measureViewport(folded.windowBounds.width, occlusion.y);
  expect(within(screen.getByTestId(railID)).queryByTestId(moreID)).toBeNull();
  expect(
    screen.getByTestId(railID).props.scrollRailPlan.pages.flat(),
  ).toContain('page:save');
  await h.report({ windowDetached: windowID });
  await h.report({
    ...singleton,
    windowObservationID: '74e9d247-3fa8-48b8-b191-b410e8735380',
  });
  expect(screen.queryByTestId(railID)).toBeNull();
  expect(
    within(screen.getByTestId(topID)).getByTestId('fixture-add'),
  ).toBeTruthy();
});

test('a settled wide Duo with a real top bar floats the registered actions, not an unresolved reading', async () => {
  const h = await mountRailActions();
  const viewport = {
    ...openGeometry,
    hasHinge: true,
    windowObservationID: windowID,
    systemTopBarFrame: {
      x: 0,
      y: 0,
      width: openGeometry.windowBounds.width,
      height: 24,
    },
  };
  await h.report({ ...viewport, hingeObservationPending: true });
  expect(screen.queryByTestId(topID)).toBeNull();
  await h.report(viewport);
  expect(screen.queryByTestId(railID)).toBeNull();
  expect(
    within(screen.getByTestId(topID)).getByTestId('fixture-add'),
  ).toBeTruthy();
  expect(screen.getByTestId('rail-test-body')).toBeVisible();
  const bottom = screen.getByTestId('navigation-bar-native-surface', {
    includeHiddenElements: true,
  });
  expect(bottom.props.actions).not.toEqual(
    expect.arrayContaining([expect.objectContaining({ id: 'page:add' })]),
  );
});
