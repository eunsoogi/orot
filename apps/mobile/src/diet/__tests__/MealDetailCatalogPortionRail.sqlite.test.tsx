import '../../../test-support/mocks/memoryDatabase';
import '../../../test-support/mocks/navigationLeaveRegistration';
import '../../../test-support/mocks/safeArea';
import '../testSupport/mockMealPhotoNative';
import { act, fireEvent, screen, within } from '@testing-library/react-native';
import { navigationText } from '../../i18n/navigation';
import { reportShortRailMount } from '../../navigation/testSupport/reportShortRailMount';
import {
  bodySave,
  cases,
  item,
  measurePortion,
  mountMeal,
  openPortion,
} from '../testSupport/mealDetailFoodRailFixture';

/** Close, then the Save of the rail, and no copy of it in the page. */
function expectTopSave() {
  expect(
    within(screen.getByTestId('floating-modal-action-overlay'))
      .getAllByRole('button')
      .map(button => button.props.testID),
  ).toEqual(['diet-food-editor-back', 'diet-food-portion-rail-save']);
  expect(bodySave('queryByRole')).toBeNull();
}

test.each(cases)(
  'existing catalog portion uses one physical rail on %s and keeps the SQLite save',
  async (_name, side, base) => {
    const fixture = await mountMeal();
    const { width, height } = base.windowBounds;
    const geometry = {
      ...base,
      navigationSide: side,
      navigationWidth: 48,
      attachedRailReceipt: '788359e3-eaaa-44b6-adf2-343a921ea405',
      windowObservationID: '22135554-b7a8-499c-8591-b104fa3aa328',
      navigationFrame: {
        x: side === 'left' ? 0 : width - 66,
        y: 64,
        width: 48,
        height: height - 128,
      },
    };
    const contained = {
      ...geometry,
      viewportBounds: { ...base.windowBounds, y: 110, height: height - 110 },
    };
    try {
      await fireEvent(
        screen.getByTestId('navigation-window-geometry-sensor'),
        'geometryChange',
        {
          nativeEvent: {
            ...geometry,
            viewportBounds: {
              ...base.windowBounds,
              x: side === 'left' ? 72 : 0,
              width: width - 72,
            },
          },
        },
      );
      await openPortion();
      await measurePortion(contained);
      const dock = () => screen.getByTestId('diet-food-editor-back-surface');
      expect(dock()).toHaveProp('layoutMode', side);
      expect(dock().props.actions).toEqual([
        expect.objectContaining({ systemImageName: 'chevron.backward' }),
        expect.objectContaining({
          systemImageName: 'checkmark',
          testID: 'diet-food-portion-rail-save',
        }),
      ]);
      expect(dock().props.actions[1].primary).toBeUndefined();
      expect(bodySave('queryByRole')).toBeNull();
      expect(screen.getAllByRole('button', { name: '저장' })).toHaveLength(1);
      const { onAction: staleAction, railActionOwner } = dock().props;
      const amount = () => screen.getByLabelText('내가 먹은 양');
      await fireEvent.changeText(amount(), '0');
      await fireEvent.press(screen.getByTestId('diet-food-portion-rail-save'));
      expect((await fixture.item())?.enteredQuantity).toEqual(
        item.enteredQuantity,
      );
      await fireEvent.changeText(amount(), '275');
      if (_name === 'expanded') {
        // A partial clip still intersects the real contour; it is not a
        // compact admission. No fabricated Top or duplicate Save can appear.
        await measurePortion({
          ...geometry,
          viewportBounds: { ...base.windowBounds, width: width - 40 },
        });
        expect(
          screen.queryByTestId('floating-modal-action-overlay'),
        ).toBeNull();
        const visibleSave = screen.queryAllByRole('button', { name: '저장' });
        expect(visibleSave.length).toBeLessThanOrEqual(1);
        // A viewport clear of the contour only admits compact after its
        // own attached measurement, even for a preserving opening.
        const disjoint = {
          ...geometry,
          viewportBounds: { ...base.windowBounds, width: width - 72 },
        };
        await measurePortion({ ...disjoint, attachedRailReceipt: undefined });
        expect(
          screen.queryByTestId('floating-modal-action-overlay'),
        ).toBeNull();
        await measurePortion(disjoint);
        expect(
          screen.queryByTestId('diet-food-editor-back-surface'),
        ).toBeNull();
        expectTopSave();
      } else {
        await measurePortion({
          ...geometry,
          viewportBounds: { ...base.windowBounds, height: 80 },
        });
        // The split view still contains the axis. The left rail fits one
        // direct target per page; the right fixture's 84pt status inset fits none.
        expect(dock()).toHaveProp('layoutMode', side);
        expect(dock()).toHaveProp('railAvailableHeight', 80);
        if (side === 'left') {
          expect(dock().props.scrollRailPlan.pages).toEqual([
            ['page:back-food-search'],
            ['page:save-food-portion'],
          ]);
          expect(dock().props.shortRailMountRequest.granted).toBe(false);
          await reportShortRailMount(dock(), true, 1);
          expect(dock().props.shortRailMountRequest.granted).toBe(true);
          expect(screen.getAllByRole('button', { name: '저장' })).toHaveLength(
            1,
          );
        } else {
          expect(dock().props.actions).toEqual([]);
          expect(dock().props.scrollRailPlan).toBeUndefined();
        }
        expect(
          screen.queryByTestId('navigation-page-action-overflow'),
        ).toBeNull();
        expect(
          screen.queryByTestId('floating-modal-action-overlay'),
        ).toBeNull();
        expect(bodySave('queryByRole')).toBeNull();
      }
      await act(() =>
        staleAction({
          nativeEvent: {
            id: 'page:save-food-portion',
            railActionOwner,
          },
        }),
      );
      expect((await fixture.item())?.enteredQuantity).toEqual(
        item.enteredQuantity,
      );
      await measurePortion(geometry);
      expect(amount()).toHaveDisplayValue('275');
      await fireEvent.press(
        screen.getByRole('button', {
          name: navigationText.back.accessibilityLabel,
        }),
      );
      expect((await fixture.item())?.enteredQuantity).toEqual(
        item.enteredQuantity,
      );
      await openPortion();
      await measurePortion(geometry);
      await fireEvent.changeText(amount(), '250');
      await fireEvent.press(screen.getByTestId('diet-food-portion-rail-save'));
      expect(await fixture.item()).toMatchObject({
        enteredQuantity: { value: 250, unit: 'ml' },
        portion: 2.5,
        foodRef: item.foodRef,
      });
      expect(screen.queryByTestId('diet-food-search-surface')).toBeNull();
    } finally {
      await fixture.close();
    }
  },
);

test('a portion without a side rail saves from the top line, not from the page', async () => {
  const fixture = await mountMeal();
  try {
    await openPortion();
    expect(screen.queryByTestId('diet-food-editor-back-surface')).toBeNull();
    expectTopSave();
    await fireEvent.changeText(screen.getByLabelText('내가 먹은 양'), '250');
    await fireEvent.press(screen.getByTestId('diet-food-portion-rail-save'));
    expect(await fixture.item()).toMatchObject({
      enteredQuantity: { value: 250, unit: 'ml' },
    });
  } finally {
    await fixture.close();
  }
});
