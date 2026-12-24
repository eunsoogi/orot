import '../../../test-support/mocks/safeArea';
import '../../../test-support/mocks/navigationLeaveRegistration';
import { emptyMealNutrients, type CustomFood } from '@orot/domain';
import {
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react-native';
import { t } from '../../i18n';
import { DietEditorSheetSurface } from '../DietEditorSheetSurface';
import { MealFoodDirectPanel } from '../MealFoodDirectPanel';
import { editorSurfaceActions } from '../MealFoodEditorSheet';

const at = '2026-12-07T05:00:00.000Z';
const food: CustomFood = {
  id: 'synthetic-food',
  name: '합성 음식',
  servingAmount: 100,
  servingUnit: 'g',
  servingLabel: '100 g',
  nutrients: { ...emptyMealNutrients(), energyKcal: 2 },
  source: 'user_custom',
  estimatedBy: null,
  createdAt: at,
  updatedAt: at,
  lastUsedAt: null,
};

test('a food typed by hand has Close, Save and Delete of the rail at the top and no copy in the page', async () => {
  const [close, save, remove] = [jest.fn(), jest.fn(), jest.fn()];
  await render(
    <DietEditorSheetSurface
      {...editorSurfaceActions({
        kind: 'direct',
        name: food.name,
        id: food.id,
        original: food,
      })}
      glassClose
      onCancel={close}
      cancelTestID="diet-food-editor-back"
      testID="editor"
    >
      <MealFoodDirectPanel
        name={food.name}
        id={food.id}
        original={food}
        saving={false}
        onSave={save}
        onRemove={remove}
      />
    </DietEditorSheetSurface>,
  );
  const top = within(screen.getByTestId('floating-modal-action-overlay'));
  const buttons = top.getAllByRole('button');
  expect(buttons.map(button => button.props.testID)).toEqual([
    'diet-food-editor-back',
    'diet-food-nutrition-rail-save',
    'diet-food-nutrition-rail-remove',
  ]);
  expect(buttons[2]!.props.navigationAction).toMatchObject({
    destructive: true,
  });
  const page = within(screen.getByTestId('diet-food-nutrition-form'));
  for (const name of [t('diet.food.save'), t('diet.food.removeCustom')])
    expect(page.queryByRole('button', { name })).toBeNull();
  await fireEvent.press(buttons[1]!);
  expect(save).toHaveBeenCalledTimes(1);
  await fireEvent.press(buttons[2]!);
  expect(remove).toHaveBeenCalledTimes(1);
  await fireEvent.press(buttons[0]!);
  expect(close).toHaveBeenCalledTimes(1);
});
