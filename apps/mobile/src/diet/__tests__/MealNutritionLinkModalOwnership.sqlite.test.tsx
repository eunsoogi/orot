import '../../../test-support/mocks/memoryDatabase';
import '../../../test-support/mocks/safeArea';
import { act, fireEvent, screen, within } from '@testing-library/react-native';
import { readMeal } from '@orot/storage';
import * as nativeLayout from '../../layout/measureModalScrollCloseFrames';
import {
  firstShortModal,
  modalWindowSensorID,
  tallModalPresenter,
} from '../../layout/testSupport/firstShortModalGeometryFixture';
import {
  closeID,
  connection,
  editor,
  geometry,
  id,
  openLink,
  overlay,
  registerNutritionLinkFixture,
  roll,
  sensor,
  sheet,
} from '../testSupport/mealNutritionLinkModalFixture';

registerNutritionLinkFixture();

import { leftSplitGeometry } from '../../navigation/testSupport/navigationSplitGeometry';

test.each(['right', 'left'] as const)(
  'actual on-menu nutrition linker cannot float above a confirmed %s rail',
  async side => {
    await editor();
    const parent = screen.getByTestId(modalWindowSensorID, sensor);
    const tall = tallModalPresenter(side);
    const full =
      side === 'left'
        ? {
            ...tall,
            ...leftSplitGeometry,
            viewportBounds: leftSplitGeometry.windowBounds,
            navigationFrame: { ...tall.navigationFrame, x: 0 },
          }
        : tall;
    await geometry(parent, full);
    await openLink();
    const child = within(sheet()).getByTestId(modalWindowSensorID, sensor);
    const stage = screen.getByTestId('diet-food-search-surface-stage');
    const layout = (height: number) =>
      fireEvent(stage, 'layout', {
        nativeEvent: { layout: { ...full.windowBounds, height } },
      });
    expect(sheet()).toHaveProp('presentationStyle', 'overFullScreen');
    const early = screen.queryByTestId(overlay) !== null;
    const { width, height } = full.windowBounds;
    const lane = { x: 90, y: 34, width: width - 180, height: height - 50 };
    const native = jest
      .spyOn(nativeLayout, 'measureModalInlineCloseFrames')
      .mockImplementation((root, body, leading, publish) => {
        expect(root).toBeTruthy();
        expect(body).toBe(leading);
        publish({
          rootSize: { width, height },
          clip: lane,
          content: lane,
          leading: lane,
        });
      });
    try {
      await layout(full.windowBounds.height);
      const shortNative = firstShortModal(side);
      await geometry(child, {
        ...full,
        navigationFrame: { ...full.navigationFrame, height: 48 },
        attachedRailReceipt: shortNative.attachedRailReceipt,
        dockedKeyboardFrame: {
          ...full.windowBounds,
          y: 330,
          height: full.windowBounds.height - 330,
        },
      });
      const short = screen.queryByTestId(overlay) !== null;
      const escape = screen.getByTestId(closeID + '-short-safe-slot');
      const staleShortClose = within(escape).getByTestId(closeID).props.onPress;
      expect(native).toHaveBeenCalled();
      expect(within(escape).getByTestId(closeID)).toHaveStyle({
        width: 44,
        height: 44,
      });
      await geometry(child, full);
      expect(screen.getByTestId(closeID + '-surface')).toHaveProp(
        'layoutMode',
        side,
      );
      expect(screen.queryByTestId(overlay)).toBeNull();
      await layout(65);
      const keyboard = screen.queryByTestId(overlay) !== null;
      await geometry(child, { windowDetached: full.windowObservationID });
      const detached = screen.queryByTestId(overlay) !== null;
      expect(screen.queryByTestId(closeID + '-short-safe-slot')).toBeNull();
      await act(async () => staleShortClose());
      expect(screen.getByTestId('diet-food-search-input')).toBeVisible();
      expect((await readMeal(connection.database, id))?.meal.menuItems).toEqual(
        [roll],
      );
      expect({ early, short, keyboard, detached }).toEqual({
        early: false,
        short: false,
        keyboard: false,
        detached: false,
      });
    } finally {
      native.mockRestore();
    }
  },
);

test('ordinary no-sidebar link remains dismissable before child measurement', async () => {
  await editor();
  await openLink();
  expect(screen.getByTestId(overlay)).toBeVisible();
  await fireEvent.press(screen.getByTestId(closeID));
  expect(screen.queryByTestId('diet-food-search-input')).toBeNull();
  expect((await readMeal(connection.database, id))?.meal.menuItems).toEqual([
    roll,
  ]);
});

test.each(['right', 'left'] as const)(
  'first attached %s short contour blocks compact Close until the rail is genuinely absent',
  async side => {
    await editor();
    await openLink();
    expect(sheet()).toHaveProp('presentationStyle', 'pageSheet');
    expect(screen.getByTestId(overlay)).toBeVisible();
    const child = within(sheet()).getByTestId(modalWindowSensorID, sensor);
    const stage = screen.getByTestId('diet-food-search-surface-stage');
    const physical = firstShortModal(side);
    expect(physical.navigationFrame).toMatchObject({ width: 48, height: 48 });
    expect(physical.attachedRailReceipt).toBeTruthy();
    await fireEvent(stage, 'layout', {
      nativeEvent: { layout: physical.windowBounds },
    });
    await geometry(child, { ...physical, hasHinge: false });
    const top = screen.queryByTestId(overlay) !== null;
    expect(screen.queryByTestId(closeID + '-surface')).toBeNull();
    expect(screen.queryByTestId(closeID + '-short-safe-slot')).toBeNull();
    const currentClose = screen.queryByTestId(closeID);
    if (top && currentClose) {
      // Positive proof that the offending newly rendered Top is actionable.
      await fireEvent.press(currentClose);
    }
    const stillOpen = screen.queryByTestId('diet-food-search-input') !== null;
    if (stillOpen) {
      await geometry(child, {
        ...physical,
        hasHinge: false,
        navigationSide: undefined,
        navigationFrame: undefined,
        navigationWidth: undefined,
        attachedRailReceipt: undefined,
        dockedKeyboardFrame: undefined,
      });
      expect(screen.getByTestId(overlay)).toBeVisible();
      await fireEvent.press(screen.getByTestId(closeID));
      expect(screen.queryByTestId('diet-food-search-input')).toBeNull();
    }
    expect((await readMeal(connection.database, id))?.meal.menuItems).toEqual([
      roll,
    ]);
    expect({ top, stillOpen }).toEqual({ top: false, stillOpen: true });
  },
);
