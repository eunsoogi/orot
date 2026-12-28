import '../../../test-support/mocks/navigationLeaveRegistration';
import '../testSupport/mockMealPhotoNative';
import { emptyMealNutrients } from '@orot/domain';
import { render, screen, within } from '@testing-library/react-native';
import { Dimensions } from 'react-native';
import { installDisplayTransitions } from '../../../test-support/displayTransitions';
import { localDateKey } from '../dietSession';
import { manualMenuItem } from '../mealEdits';
import { mealPhotoNative } from '../mealPhotoNative';
import { TodayMealsSection } from '../TodayMealsSection';
import { saveExportMeal } from '../testSupport/dietExportSupport';
import { DietHomeScreen } from '../testSupport/dietHomeScreen';
import {
  DietProviders,
  dietScreenFixture,
} from '../testSupport/dietScreenSupport';
import { expectNutritionRows } from '../testSupport/nutritionRows';

const keys = [
  'energyKcal',
  'carbohydrateG',
  'proteinG',
  'fatG',
  'sugarsG',
  'sodiumMg',
] as const;
const exerciseDisplay = installDisplayTransitions();
const originalWindow = Dimensions.get('window');
let fixture: Awaited<ReturnType<typeof dietScreenFixture>>;
let mealId: string;
beforeEach(async () => {
  const today = localDateKey();
  fixture = await dietScreenFixture(today);
  jest.mocked(mealPhotoNative).mockReturnValue(fixture.native);
  ({ mealId } = await saveExportMeal(fixture, `${today}T03:00:00.000Z`, 1));
  const { meal } = (await fixture.repository.readMeal(mealId))!;
  await fixture.repository.updateMeal({
    ...meal,
    menuItems: [
      {
        ...manualMenuItem('합성 메뉴'),
        nutritionSource: 'ai_estimated',
        nutrientsPerServing: {
          ...emptyMealNutrients(),
          energyKcal: 1234,
          carbohydrateG: 104.25,
          proteinG: 0,
          sugarsG: 3,
          sodiumMg: 1875,
        },
      },
    ],
  });
});
afterEach(() => {
  fixture.close();
  Dimensions.set({ window: originalWindow });
});

const show = (children: React.ReactNode) =>
  render(
    <DietProviders repository={fixture.repository} session={fixture.session}>
      {children}
    </DietProviders>,
  );
const showToday = (compact = false) =>
  show(<TodayMealsSection compact={compact} onOpenDiet={jest.fn()} />);
const showDiet = async () => {
  await show(<DietHomeScreen actions={fixture.actions} />);
  await screen.findByTestId('diet-nutrition-day');
};
const drawn = (prefix: string) =>
  keys.map(key => {
    const value = within(screen.getByTestId(`${prefix}-${key}`)).getByText(
      / (kcal|g|mg)$/,
    );
    return value.children
      .map(part => (typeof part === 'string' ? part : part.children.join('')))
      .join('');
  });

test.each([false, true])(
  'today on the Overview tab draws calories first and then the five values, compact %s',
  async compact => {
    await showToday(compact);
    await screen.findByText('1,234 kcal');
    expectNutritionRows('overview-meal');
  },
);

test('the day total in the Diet tab draws calories first and then the five values', async () => {
  await showDiet();
  expectNutritionRows('diet-day-total-macro');
});

test('a meal card draws and speaks calories first and then the five values', async () => {
  await showDiet();
  expectNutritionRows('diet-meal-total-macro');
  expect(screen.getByTestId(`diet-meal-card-${mealId}`)).toHaveAccessibleName(
    /열량 1,234 kcal 추정 포함, 탄수화물 .+, 단백질 0 g .+, 지방 영양 정보 없음, 당류 3 g .+, 나트륨 1,875 mg 추정 포함$/,
  );
});

test('today shows the same six values in both tabs', async () => {
  const today = await showToday();
  await screen.findByText('1,234 kcal');
  const overview = drawn('overview-meal');
  await today.unmount();
  await showDiet();
  expect(overview).toEqual(drawn('diet-day-total-macro'));
  expect(overview).toEqual([
    '1,234 kcal',
    '104 g',
    '0 g',
    '- g',
    '3 g',
    '1,875 mg',
  ]);
});

test('a day without a meal keeps all six cells with the missing sign', async () => {
  await fixture.repository.deleteMeal(mealId, new Date().toISOString());
  await showToday();
  expect(drawn('overview-meal')).toEqual([
    '- kcal',
    '- g',
    '- g',
    '- g',
    '- g',
    '- mg',
  ]);
  expectNutritionRows('overview-meal');
});

test('the largest text keeps both meal actions after the values with a full touch area', async () => {
  Dimensions.set({
    window: { ...originalWindow, width: 320, fontScale: 3.12 },
  });
  await showToday();
  await screen.findByText('1,234 kcal');
  expectNutritionRows('overview-meal');
  const totals = screen.getByTestId('overview-meal-energyKcal').parent!.parent!;
  const add = screen.getByRole('button', { name: '식단 추가' });
  expect(add.parent!.children).toEqual([totals, add]);
  expect(add).toHaveStyle({ minHeight: 48 });
  expect(add).toBeEnabled();
  const open = screen.getByRole('button', { name: '식단 보기' });
  expect(open).toHaveStyle({ minHeight: 44, minWidth: 44 });
  expect(open).toBeEnabled();
  // Nothing leaves the normal flow, so later content always starts below.
  for (const node of [totals, ...totals.children, add, open])
    if (typeof node !== 'string')
      expect(node).not.toHaveStyle({ position: 'absolute' });
});

test('leaving, returning and locking keep the six values of today', async () => {
  const loadDay = jest.spyOn(fixture.repository, 'loadDay');
  await showToday();
  await screen.findByText('1,234 kcal');
  const before = screen.toJSON();
  await exerciseDisplay(() => expect(screen.toJSON()).toEqual(before));
  expect(loadDay).toHaveBeenCalledTimes(1);
});

test('leaving, returning and locking keep the Diet tab totals', async () => {
  await showDiet();
  const values = () => [
    drawn('diet-day-total-macro'),
    drawn('diet-meal-total-macro'),
  ];
  const before = values();
  await exerciseDisplay(() => expect(values()).toEqual(before));
});
