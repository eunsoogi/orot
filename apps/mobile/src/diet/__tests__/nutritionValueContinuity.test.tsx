import {
  emptyMealNutrients,
  mealNutritionTotals,
  type MealMenuItem,
} from '@orot/domain';
import { render, screen } from '@testing-library/react-native';
import { DietNutritionSummary } from '../DietNutritionSummary';
import { MealFoodPortionNutritionPreview } from '../MealFoodPortionFooter';
import { manualMenuItem } from '../mealEdits';

type Node = ReturnType<typeof screen.getByTestId>;
const text = (node: Node | string): string =>
  typeof node === 'string' ? node : node.children.map(text).join('');

/** Every drawn text of a cell with the words VoiceOver uses in its place. */
const cell = (prefix: string, key: string) =>
  screen
    .getByTestId(`${prefix}-${key}`)
    .children.map(node =>
      typeof node === 'string'
        ? node
        : [
            text(node),
            node.props.accessibilityLabel,
            node.props.accessibilityElementsHidden && 'silent',
          ]
            .filter(Boolean)
            .join(' | '),
    );

const amounts = {
  energyKcal: 822.96,
  carbohydrateG: 104.26,
  proteinG: 0,
  fatG: 7.04,
  sugarsG: 0.4,
  sodiumMg: 1249.5,
};
const item = (
  nutritionSource: MealMenuItem['nutritionSource'],
  nutrients: Record<keyof typeof amounts, number | null>,
): MealMenuItem => ({
  ...manualMenuItem('합성 메뉴'),
  nutritionSource,
  portion: 1.5,
  nutrientsPerServing: { ...emptyMealNutrients(), ...nutrients },
});

const expected = [
  ['energyKcal', '열량', '1,234 kcal', 'kcal'],
  ['carbohydrateG', '탄수화물', '156 g', 'g'],
  ['proteinG', '단백질', '0 g', 'g'],
  ['fatG', '지방', '11 g', 'g'],
  ['sugarsG', '당류', '0.6 g', 'g'],
  ['sodiumMg', '나트륨', '1,874 mg', 'mg'],
] as const;

// These words, amounts and units predate the two-row layout and must outlive it.
test.each(expected)(
  '%s keeps its rounding, unit, missing sign and estimate wording',
  async (key, label, value, unit) => {
    const places = (menu: MealMenuItem) => {
      const totals = mealNutritionTotals([menu]);
      return (
        <>
          <DietNutritionSummary scope="day" totals={totals} />
          <DietNutritionSummary scope="meal" totals={totals} />
          <MealFoodPortionNutritionPreview previewItem={menu} />
        </>
      );
    };
    const view = await render(places(item('user_custom', amounts)));
    const day = 'diet-day-total-macro';
    const meal = 'diet-meal-total-macro';
    const portion = 'diet-food-portion-macro';
    for (const prefix of [day, meal, portion])
      expect(cell(prefix, key)).toEqual([label, value]);

    await view.rerender(places(item('ai_estimated', amounts)));
    const compact = [
      label,
      `${value} | ${value}, 추정 포함`,
      '추정 포함 | silent',
    ];
    expect(cell(day, key)).toEqual(compact);
    expect(cell(portion, key)).toEqual(compact);
    expect(cell(meal, key)).toEqual([label, value, '추정 포함']);

    await view.rerender(
      places(item('ai_estimated', { ...amounts, [key]: null })),
    );
    for (const prefix of [day, meal, portion])
      expect(cell(prefix, key)).toEqual([label, `- ${unit} | 영양 정보 없음`]);
  },
);
