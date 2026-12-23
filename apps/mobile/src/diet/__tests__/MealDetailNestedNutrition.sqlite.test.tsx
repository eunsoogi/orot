import '../../../test-support/mocks/memoryDatabase';
import '../../../test-support/mocks/navigationLeaveRegistration';
import '../../../test-support/mocks/safeArea';
import '../testSupport/mockMealPhotoNative';
import { AccessibilityInfo } from 'react-native';
import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from '@testing-library/react-native';
import { t } from '../../i18n';
const formForReopen = () =>
  within(screen.getByTestId('diet-food-nutrition-form'));

import { changeUnit } from '../testSupport/mealFoodUnitTestSupport';
import {
  cases,
  item,
  measurePortion,
  mountMeal,
  openPortion,
} from '../testSupport/mealDetailFoodRailFixture';

test.each([['compact', null, null] as const, ...cases])(
  'nested editable nutrition on %s returns to the typed portion without a write',
  async (_name, side, base) => {
    const f = await mountMeal();
    const focus = jest.spyOn(AccessibilityInfo, 'sendAccessibilityEvent');
    const openNutrition = () =>
      fireEvent.press(
        screen.getByRole('button', { name: t('diet.food.editNutrition') }),
      );
    const people = () =>
      within(screen.getByTestId('diet-food-sharing-card')).getByRole('button', {
        name: t('diet.food.peopleCount', { people: 2 }),
      });
    const amount = () =>
      within(screen.getByTestId('diet-food-quantity-controls')).getByLabelText(
        t('diet.food.portion'),
      );
    const phoneFrame = {
      windowBounds: { x: 0, y: 0, width: 390, height: 760 },
      safeAreaInsets: { top: 59, left: 0, right: 0, bottom: 34 },
      reservedRegionsSupported: true,
      reservedRegions: [],
    };
    try {
      if (!side) {
        await fireEvent(
          screen.getByTestId('navigation-window-geometry-sensor', {
            includeHiddenElements: true,
          }),
          'geometryChange',
          { nativeEvent: { ...phoneFrame, hasHinge: false } },
        );
      }
      await openPortion();
      if (side && base) {
        const { width, height } = base.windowBounds;
        await measurePortion({
          ...base,
          navigationSide: side,
          navigationFrame: {
            x: side === 'left' ? 0 : width - 66,
            y: 64,
            width: 48,
            height: height - 128,
          },
        });
      }
      await changeUnit(0);
      await fireEvent.changeText(amount(), '1.3');
      await fireEvent.press(people());
      const parentDock = side
        ? screen.getByTestId('diet-food-editor-back-surface').props.onAction
        : undefined;
      await openNutrition();
      if (parentDock) {
        await act(() =>
          parentDock({ nativeEvent: { id: 'page:save-food-portion' } }),
        );
        expect(await f.item()).toMatchObject(item);
      }
      const form = within(
        await screen.findByTestId('diet-food-nutrition-form'),
      );
      expect(screen.queryByTestId('diet-food-quantity-controls')).toBeNull();
      expect(form.queryByText('100 mL')).toBeNull();
      expect(form.queryByLabelText('기준량')).toBeNull();
      expect(
        form.getByLabelText(t('diet.food.amountSection')),
      ).toHaveDisplayValue('100');
      expect(form.getByTestId('diet-food-snapshot-macro-strip')).toHaveProp(
        'horizontal',
        true,
      );
      await fireEvent.changeText(form.getByLabelText('열량 (kcal)'), '12');
      if (side && base) {
        const { width, height } = base.windowBounds;
        // A shorter compatible presentation keeps its measured side and both actions.
        await measurePortion({
          ...base,
          viewportBounds: { ...base.windowBounds, y: 40, height: height - 40 },
          navigationSide: side,
          navigationFrame: {
            x: side === 'left' ? 0 : width - 66,
            y: 64,
            width: 48,
            height: height - 128,
          },
        });
        const dock = screen.getByTestId('diet-food-editor-back-surface');
        expect(dock).toHaveProp('layoutMode', side);
        expect(dock.props.actions).toEqual([
          expect.objectContaining({ systemImageName: 'chevron.backward' }),
          expect.objectContaining({ systemImageName: 'checkmark' }),
        ]);
        expect(
          screen.queryByTestId('floating-modal-action-overlay'),
        ).toBeNull();
        expect(screen.queryByTestId('modal-direct-bottom-dock')).toBeNull();
      } else {
        const fallbackStillOwns = () => {
          expect(
            screen.queryByTestId('floating-modal-action-overlay'),
          ).toBeNull();
          expect(screen.queryByTestId('modal-direct-bottom-dock')).toBeNull();
          expect(screen.getByTestId('diet-food-editor-back')).toBeEnabled();
          expect(
            form.getByRole('button', { name: t('diet.food.save') }),
          ).toBeEnabled();
        };
        expect(screen.getByTestId('modal-direct-bottom-dock')).toBeVisible();
        await measurePortion({ ...phoneFrame, hingeObservationPending: true });
        fallbackStillOwns();
        expect(screen.getAllByTestId('diet-food-editor-back')).toHaveLength(1);
        expect(
          screen.getAllByRole('button', { name: t('diet.food.save') }),
        ).toHaveLength(1);
        await measurePortion({ ...phoneFrame, hasHinge: false });
        const top = within(screen.getByTestId('modal-direct-bottom-dock'));
        expect(top.getByTestId('diet-food-editor-back')).toBeEnabled();
        expect(top.getByTestId('diet-food-nutrition-rail-save')).toBeEnabled();
        expect(
          screen.queryByTestId('diet-food-editor-back-surface'),
        ).toBeNull();
      }
      expect(
        form.queryByRole('button', { name: t('diet.food.save') }),
      ).toBeNull();
      expect(
        screen.getAllByRole('button', { name: t('diet.food.save') }),
      ).toHaveLength(1);
      const previousFocusCount = focus.mock.calls.length;
      await fireEvent.press(screen.getByTestId('diet-food-editor-back'));
      expect(await f.item()).toMatchObject(item);
      await screen.findByTestId('diet-food-quantity-controls');
      expect(amount()).toHaveDisplayValue('1.3');
      expect(screen.getByTestId('diet-food-unit-select')).toHaveProp(
        'accessibilityValue',
        {
          text: t('diet.food.unitServings'),
        },
      );
      expect(people().props.accessibilityState).toMatchObject({
        disabled: false,
        selected: true,
      });
      await waitFor(() =>
        expect(focus.mock.calls.length).toBeGreaterThan(previousFocusCount),
      );
      await openNutrition();
      expect(formForReopen().getByLabelText('열량 (kcal)')).toHaveDisplayValue(
        '2',
      );
      expect(await f.item()).toMatchObject(item);
      if (!side) {
        await fireEvent.changeText(
          formForReopen().getByLabelText('열량 (kcal)'),
          '0',
        );
        await fireEvent.press(
          within(screen.getByTestId('modal-direct-bottom-dock')).getByTestId(
            'diet-food-nutrition-rail-save',
          ),
        );
        expect(await f.item()).toMatchObject({
          enteredQuantity: item.enteredQuantity,
          nutrientsPerServing: { energyKcal: 0, proteinG: null },
        });
      }
    } finally {
      focus.mockRestore();
      await f.close();
    }
  },
);
