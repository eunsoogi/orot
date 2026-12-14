import { emptyMealNutrients } from '@orot/domain';
import { render, screen, within } from '@testing-library/react-native';
import {
  MealFoodPortionFooter,
  MealFoodPortionNutritionPreview,
} from '../MealFoodPortionFooter';
import { manualMenuItem } from '../mealEdits';

test('shows six shared nutrition cells for eaten portion and calories exactly once', async () => {
  const item = {
    ...manualMenuItem('Synthetic'),
    portion: 1.5,
    nutritionSource: 'user_custom' as const,
    nutrientsPerServing: {
      ...emptyMealNutrients(),
      energyKcal: 100,
      carbohydrateG: 12,
      proteinG: 0,
      sugarsG: 2,
      sodiumMg: 80,
    },
  };
  const save = jest.fn();
  const view = await render(
    <>
      <MealFoodPortionNutritionPreview previewItem={item} />
      <MealFoodPortionFooter
        personal="1.5인분"
        spoken="1.5인분"
        invalid={false}
        saving={false}
        onSave={save}
      />
    </>,
  );
  const preview = within(screen.getByTestId('diet-food-portion-nutrients'));
  for (const [key, value] of [
    ['energyKcal', '150 kcal'],
    ['carbohydrateG', '18 g'],
    ['proteinG', '0 g'],
    ['fatG', '- g'],
    ['sugarsG', '3 g'],
    ['sodiumMg', '120 mg'],
  ]) {
    expect(
      within(preview.getByTestId('diet-food-portion-macro-' + key)).getByText(
        value,
      ),
    ).toBeVisible();
  }
  expect(screen.getAllByText('150 kcal')).toHaveLength(1);
  expect(
    screen.getByTestId('diet-food-personal-amount', {
      includeHiddenElements: true,
    }),
  ).toHaveTextContent('1.5인분');
  await view.rerender(<MealFoodPortionNutritionPreview previewItem={null} />);
  expect(screen.queryByTestId('diet-food-portion-nutrients')).toBeNull();
});
