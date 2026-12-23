import '../../../test-support/mocks/memoryDatabase';
import '../../../test-support/mocks/navigationLeaveRegistration';
import '../../../test-support/mocks/safeArea';
import '../testSupport/mockMealPhotoNative';
import { emptyMealNutrients, type CustomFood } from '@orot/domain';
import { act, fireEvent, screen, within } from '@testing-library/react-native';
import { ActionSheetIOS } from 'react-native';
import { t } from '../../i18n';
import { reportShortRailMount } from '../../navigation/testSupport/reportShortRailMount';
import { openBundledNutritionReference } from '../../nutritionReference/openBundledNutritionReference';
import { changeUnit } from '../testSupport/mealFoodUnitTestSupport';
import {
  cases,
  item,
  measurePortion,
  mountMeal,
  openPortion,
} from '../testSupport/mealDetailFoodRailFixture';

jest.mock('../../nutritionReference/openBundledNutritionReference', () => ({
  openBundledNutritionReference: jest.fn(),
}));

const custom: CustomFood = {
  id: 'synthetic-custom-vault-item',
  name: '합성 이름',
  source: 'user_custom',
  servingLabel: '기존 개인 기준',
  servingUnit: null,
  servingAmount: null,
  nutrients: { ...emptyMealNutrients(), sugarsG: 0 },
  createdAt: '2026-12-12T03:00:00.000Z',
  updatedAt: '2026-12-12T03:00:00.000Z',
  lastUsedAt: null,
  estimatedBy: null,
};

const dock = () => screen.getByTestId('diet-food-editor-back-surface');
const form = () => within(screen.getByTestId('diet-food-nutrition-form'));
const save = () => screen.getByRole('button', { name: '저장' });
async function openSnapshot() {
  await openPortion();
  await fireEvent.press(
    screen.getByRole('button', { name: t('diet.food.editNutrition') }),
  );
  await screen.findByTestId('diet-food-nutrition-form');
}

test.each(cases)(
  'snapshot on %s keeps one measured Save and closes without writing until Save',
  async (_name, side, base) => {
    const largeType =
      _name === 'left split'
        ? jest
            .spyOn(jest.requireActual('react-native'), 'useWindowDimensions')
            .mockReturnValue({
              width: 320,
              height: 760,
              fontScale: 2.4,
              scale: 3,
            })
        : undefined;
    const f = await mountMeal(custom);
    const menu = jest
      .spyOn(ActionSheetIOS, 'showActionSheetWithOptions')
      .mockImplementation(() => {});
    const { width, height } = base.windowBounds;
    const geometry = {
      ...base,
      navigationSide: side,
      attachedRailReceipt: 'da8a1f86-3287-4a58-9ce9-28ceb4c7bc11',
      windowObservationID: '91897897-49bb-426a-a047-fc70f85706ca',
      navigationFrame: {
        x: side === 'left' ? 0 : width - 66,
        y: 64,
        width: 48,
        height: height - 128,
      },
    };
    try {
      await openSnapshot();
      expect(screen.queryByTestId('diet-food-editor-back-surface')).toBeNull();
      expect(screen.queryByTestId('floating-modal-action-overlay')).toBeNull();
      expect(screen.getByTestId('diet-food-editor-back')).toBeEnabled();
      expect(form().getByRole('button', { name: '저장' })).toBeEnabled();
      expect(form().queryByLabelText('기준량 이름')).toBeNull();
      expect(form().queryByText(/더 보기|접기|영양 정보 수정/u)).toBeNull();
      expect(form().getByText('당류 (g)')).toBeVisible();
      expect(form().getByText('열량 (kcal)')).toBeVisible();
      expect(form().getByText('나트륨 (mg)')).toBeVisible();
      if (largeType)
        expect(form().getByTestId('diet-food-snapshot-macro-strip')).toHaveProp(
          'horizontal',
          true,
        );
      await measurePortion(geometry);
      expect(dock()).toHaveProp('layoutMode', side);
      expect(dock().props.actions).toEqual([
        expect.objectContaining({ systemImageName: 'chevron.backward' }),
        expect.objectContaining({
          systemImageName: 'checkmark',
          testID: 'diet-food-nutrition-rail-save',
        }),
      ]);
      expect(screen.getAllByRole('button', { name: '저장' })).toHaveLength(1);
      expect(form().queryByRole('button', { name: '저장' })).toBeNull();
      expect(
        screen.queryByTestId('diet-food-nutrition-rail-remove'),
      ).toBeNull();
      await fireEvent.changeText(form().getByLabelText('열량 (kcal)'), '13');
      await measurePortion({
        ...geometry,
        viewportBounds: { ...base.windowBounds, height: 80 },
      });
      // Shortening a sheet on the same axis cannot restore an inline Back or
      // Save. Its current status reservation controls whether one target fits.
      expect(dock()).toHaveProp('layoutMode', side);
      expect(dock()).toHaveProp('railAvailableHeight', 80);
      expect(screen.queryByTestId('floating-modal-action-overlay')).toBeNull();
      expect(form().queryByRole('button', { name: '저장' })).toBeNull();
      expect(form().getByLabelText('열량 (kcal)')).toHaveDisplayValue('13');
      if (side === 'left') {
        // One entire target fits in the current rail. Keep each real action
        // on its own direct vertical page rather than hiding them in More.
        expect(dock().props.scrollRailPlan.pages).toEqual([
          ['page:back-food-search'],
          ['page:save-food-nutrition'],
        ]);
        expect(screen.getAllByTestId('diet-food-editor-back')).toHaveLength(1);
        expect(
          screen.queryByTestId('navigation-page-action-overflow'),
        ).toBeNull();
        await reportShortRailMount(dock(), true, 1);
        await fireEvent.press(
          within(dock()).getByTestId('diet-food-editor-back'),
        );
        expect(menu).not.toHaveBeenCalled();
      } else {
        expect(screen.queryByTestId('diet-food-editor-back')).toBeNull();
        expect(screen.queryByRole('button', { name: '저장' })).toBeNull();
        expect(dock()).toHaveProp('actions', []);
        await fireEvent(
          screen.getByTestId('diet-food-search-surface'),
          'accessibilityEscape',
        );
      }
      expect(await f.item()).toMatchObject(item);
      await screen.findByTestId('diet-food-quantity-controls');
      await fireEvent.press(
        screen.getByRole('button', { name: t('diet.food.editNutrition') }),
      );
      await measurePortion(geometry);
      expect(form().getByLabelText('열량 (kcal)')).toHaveDisplayValue('2');
      await fireEvent.changeText(form().getByLabelText('열량 (kcal)'), '0');
      // An ownerless synthetic callback must not write; the mounted control supplies the owner.
      await act(() =>
        dock().props.onAction({
          nativeEvent: { id: 'page:save-food-nutrition' },
        }),
      );
      expect(await f.item()).toMatchObject(item);
      await fireEvent.press(
        screen.getByTestId('diet-food-nutrition-rail-save'),
      );
      expect(await f.item()).toMatchObject({
        enteredQuantity: item.enteredQuantity,
        servingAmount: 100,
        servingUnit: 'ml',
        servingLabel: '100 mL',
        foodRef: null,
        nutrientsPerServing: { energyKcal: 0, proteinG: null },
      });
      expect(await f.custom(custom.id)).toMatchObject(custom);
    } finally {
      largeType?.mockRestore();
      await f.close();
      menu.mockRestore();
    }
  },
);

test('custom-food edit retains untouched legacy basis, then reopens exact custom servings and leaves meal alone', async () => {
  jest.mocked(openBundledNutritionReference).mockResolvedValue({
    dataVersion: 'synthetic',
    indexMode: 'none',
    readOrigin: async () => null,
    search: async () => [],
  });
  const f = await mountMeal(custom);
  async function openCustom(name: string) {
    await fireEvent.changeText(
      screen.getByPlaceholderText(t('diet.food.query')),
      name,
    );
    await fireEvent.press(
      await screen.findByRole('button', { name: t('diet.food.editCustom') }),
    );
  }
  try {
    await fireEvent.press(await screen.findByTestId('diet-meal-food-search'));
    await openCustom(custom.name);
    const base = cases[0][2];
    const { height } = base.windowBounds;
    await measurePortion({
      ...base,
      navigationSide: 'left',
      navigationFrame: { x: 0, y: 64, width: 48, height: height - 128 },
    });
    expect(dock()).toHaveProp('layoutMode', 'left');
    expect(dock().props.actions).toEqual([
      expect.objectContaining({ systemImageName: 'chevron.backward' }),
      expect.objectContaining({ systemImageName: 'checkmark' }),
      expect.objectContaining({ systemImageName: 'trash', destructive: true }),
    ]);
    expect(
      form().getByTestId('diet-food-nutrition-basis-label'),
    ).toHaveTextContent(custom.servingLabel);
    await fireEvent.changeText(form().getByLabelText('열량 (kcal)'), '9');
    await fireEvent.press(save());
    expect(await f.custom(custom.id)).toMatchObject({
      servingLabel: custom.servingLabel,
      servingAmount: null,
      servingUnit: null,
      nutrients: { energyKcal: 9, sugarsG: 0 },
    });
    await openCustom(custom.name);
    await changeUnit(1);
    await fireEvent.changeText(form().getByLabelText('기준량'), '75');
    await fireEvent.press(save());
    expect(await f.custom(custom.id)).toMatchObject({
      servingLabel: '75 g',
      servingAmount: 75,
      servingUnit: 'g',
    });
    await openCustom(custom.name);
    await changeUnit(0);
    await fireEvent.changeText(form().getByLabelText('기준량'), '2');
    await fireEvent.press(save());
    expect(await f.custom(custom.id)).toMatchObject({
      servingLabel: '2인분',
      servingAmount: null,
      servingUnit: null,
    });
    await openCustom(custom.name);
    expect(form().getByLabelText('기준량')).toHaveDisplayValue('2');
    expect(await f.item()).toMatchObject(item);
  } finally {
    await f.close();
  }
});
