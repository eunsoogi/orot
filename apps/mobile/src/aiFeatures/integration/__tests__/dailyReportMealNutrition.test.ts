import { emptyMealNutrients, mealNutritionTotals } from '@orot/domain';
import { food } from '../../../../../../packages/storage/__tests__/mealStorageSupport';
import {
  dailyMealRevision,
  dailyMealNutritionRevisionPrefix,
  dailyReportMealNutrition,
} from '../dailyReportMealNutrition';

const meal = (
  id: string,
  sodiumMg: number | null,
  ai = false,
  energyKcal: number | null = null,
) => ({
  id,
  slot: id === 'lunch' ? '점심' : '저녁',
  localNutrition: mealNutritionTotals([
    food({
      portion: id === 'lunch' ? 2 : 1,
      nutritionSource: ai ? 'ai_estimated' : 'user_custom',
      nutrientsPerServing: {
        ...emptyMealNutrients(),
        sodiumMg,
        proteinG: 8,
        energyKcal,
      },
    }),
  ])!,
});

test('known portions produce a short source-backed finding rather than meal rows', () => {
  const result = dailyReportMealNutrition([
    meal('lunch', 330),
    meal('dinner', 190),
  ]);
  expect(result).toEqual({
    text: '오늘 기록한 식단에서 확인된 합계는 나트륨 850 mg, 단백질 24 g이에요. 이 중 나트륨 660 mg은 점심 기록에서 왔어요.',
    sourceReferences: [
      { source: 'meal', recordId: 'lunch' },
      { source: 'meal', recordId: 'dinner' },
    ],
  });
});

test('a nutrient absent from any observed meal or estimated is not presented as a measured total', () => {
  expect(
    dailyReportMealNutrition([meal('lunch', null), meal('dinner', 190)])?.text,
  ).not.toContain('나트륨');
  expect(
    dailyReportMealNutrition([meal('lunch', 330, true), meal('dinner', 190)]),
  ).toBeUndefined();
  expect(dailyReportMealNutrition([meal('lunch', 0)])?.text).toContain(
    '나트륨 0 mg',
  );
});

test('complete measured calories lead and use the original meal references', () => {
  expect(
    dailyReportMealNutrition([
      meal('lunch', 330, false, 300),
      meal('dinner', 190, false, 150),
    ]),
  ).toEqual({
    text: '오늘 기록한 식단에서 확인된 합계는 열량 750 kcal, 나트륨 850 mg이에요. 이 중 열량 600 kcal은 점심 기록에서 왔어요.',
    sourceReferences: [
      { source: 'meal', recordId: 'lunch' },
      { source: 'meal', recordId: 'dinner' },
    ],
  });
});

test('measured zero calories remain visible instead of being replaced by other nutrients', () => {
  expect(dailyReportMealNutrition([meal('lunch', 330, false, 0)])?.text).toBe(
    '오늘 기록한 식단에서 확인된 합계는 열량 0 kcal, 나트륨 660 mg이에요.',
  );
});

test('partial calorie coverage cannot become a measured calorie total', () => {
  const measured = dailyReportMealNutrition([
    meal('lunch', 330, false, 300),
    meal('dinner', 190),
  ])?.text;
  expect(measured).toContain('나트륨 850 mg, 단백질 24 g');
  expect(measured).not.toContain('열량');
  expect(
    dailyReportMealNutrition([
      meal('lunch', 330, false, 300),
      meal('dinner', 190, true, 150),
    ]),
  ).toBeUndefined();
});

test('a nutrients-only change retires the new citation without modifying its legacy identity', () => {
  const fact = { time: '08:00', slot: '아침', menuNames: ['합성 식사'] };
  const instant = '2035-01-01T08:00:00.000Z';
  const earlier = dailyMealRevision(
    fact,
    instant,
    meal('lunch', 330).localNutrition,
  );
  const later = dailyMealRevision(
    fact,
    instant,
    meal('lunch', 331).localNutrition,
  );
  expect(earlier).toMatch(new RegExp('^' + dailyMealNutritionRevisionPrefix));
  expect(later).not.toBe(earlier);
  expect(dailyMealRevision(fact, instant)).not.toContain(
    dailyMealNutritionRevisionPrefix,
  );
});
