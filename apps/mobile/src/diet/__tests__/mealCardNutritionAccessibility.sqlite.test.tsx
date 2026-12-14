import { emptyMealNutrients } from '@orot/domain';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { MealCard } from '../MealCard';
import { manualMenuItem } from '../mealEdits';
import { saveExportMeal } from '../testSupport/dietExportSupport';
import { dietScreenFixture } from '../testSupport/dietScreenSupport';

test('one saved Diet card reads each menu, eaten portion and whole-meal totals without replacing its action', async () => {
  const fixture = await dietScreenFixture();
  const onOpen = jest.fn();
  try {
    const { mealId } = await saveExportMeal(
      fixture,
      '2026-12-07T03:44:00.000Z',
      1,
    );
    const original = (await fixture.repository.readMeal(mealId))!;
    await fixture.repository.updateMeal({
      ...original.meal,
      menuItems: [
        {
          ...manualMenuItem('합성 국수'),
          nutritionSource: 'user_custom',
          portion: 1.5,
          servingAmount: 100,
          servingUnit: 'g',
          servingLabel: '100 g',
          nutrientsPerServing: {
            ...emptyMealNutrients(),
            carbohydrateG: 12,
            proteinG: 0,
          },
        },
        manualMenuItem('합성 반찬'),
      ],
    });
    const stored = (await fixture.repository.readMeal(mealId))!;
    const view = await render(
      <MealCard stored={stored} files={null} onOpen={onOpen} />,
    );
    try {
      const card = screen.getByTestId(`diet-meal-card-${mealId}`);
      expect(card).toHaveAccessibleName(
        /합성 국수, 1\.5인분; 합성 반찬, 1인분.*탄수화물 18 g · 확인된 항목 합계, 단백질 0 g · 확인된 항목 합계/,
      );
      expect(card).toHaveAccessibleName(/지방 영양 정보 없음/);
      expect(card).not.toHaveAccessibleName(
        /음식 2개 중 1개 기준|건 제외|참고용|일부 기록/,
      );
      await fireEvent.press(card);
      expect(onOpen).toHaveBeenCalledTimes(1);
    } finally {
      await view.unmount();
    }
  } finally {
    fixture.close();
  }
});
