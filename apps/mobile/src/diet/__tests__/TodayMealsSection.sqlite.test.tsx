import { useState } from 'react';
import { AppState } from 'react-native';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react-native';
import { emptyMealNutrients, type MealMenuItem } from '@orot/domain';
import { DietHomeRoute } from '../DietHomeRoute';
import { MealCard } from '../MealCard';
import { MealMenuEditor } from '../MealMenuEditor';
import { localDateKey } from '../dietSession';
import { mealIdsFor } from '../dietRegistration';
import { chooseAddPhotoSource } from '../dietPrompts';
import { mealPhotoNative } from '../mealPhotoNative';
import { TodayMealsSection } from '../TodayMealsSection';
import {
  DietProviders,
  dietScreenFixture,
} from '../testSupport/dietScreenSupport';
import { preparedPhoto, storedResult } from '../testSupport/dietTestSupport';

jest.mock('../../navigation', () => ({
  useNavigationLeaveStateRegistration: jest.fn(),
}));
jest.mock('../dietPrompts', () => ({
  ...jest.requireActual('../dietPrompts'),
  chooseAddPhotoSource: jest.fn(async () => 'album'),
}));
jest.mock('../mealPhotoNative', () => ({
  ...jest.requireActual('../mealPhotoNative'),
  mealPhotoNative: jest.fn(),
}));

const known: MealMenuItem = {
  name: '아침',
  nameSource: 'manual',
  nutritionSource: 'user_custom',
  foodRef: null,
  servingLabel: '1회',
  servingAmount: null,
  servingUnit: null,
  nutrientsPerServing: {
    ...emptyMealNutrients(),
    carbohydrateG: 12,
    proteinG: 0,
    sugarsG: 2,
  },
  portion: 1,
  shareTotal: null,
  sharePeople: null,
};
let fixture: Awaited<ReturnType<typeof dietScreenFixture>>;
let today: string;
beforeEach(async () => {
  jest.clearAllMocks();
  today = localDateKey();
  fixture = await dietScreenFixture();
  jest.mocked(mealPhotoNative).mockReturnValue(fixture.native);
});
afterEach(() => {
  fixture.close();
  jest.useRealTimers();
  jest.restoreAllMocks();
});
async function saveMeal(id: string, item: MealMenuItem) {
  // The photo fixture records UTC+09. Noon local is 03:00Z.
  const photo = preparedPhoto(id, `${today}T03:00:00.000Z`);
  fixture.store(photo.id);
  const drafts = [{ key: photo.id, photos: [photo] }];
  await fixture.repository.saveDrafts(
    drafts,
    mealIdsFor(drafts),
    new Date().toISOString(),
  );
  const persisted = await fixture.repository.readMeal(`meal-${photo.id}`);
  if (!persisted) throw new Error('Expected a persisted meal');
  const meal = { ...persisted.meal, menuItems: [item] };
  await fixture.repository.updateMeal(meal);
  return meal;
}
function amount(key: string) {
  return within(screen.getByTestId(`overview-meal-${key}`));
}

function hasDecorativeSymbol(
  node: ReturnType<typeof screen.getByTestId>,
  name: string,
): boolean {
  return (
    (node.props.symbolName === name &&
      node.props.accessibilityElementsHidden === true) ||
    node.children.some(
      child => typeof child !== 'string' && hasDecorativeSymbol(child, name),
    )
  );
}
function withDiet(children: React.ReactNode) {
  return (
    <DietProviders repository={fixture.repository} session={fixture.session}>
      {children}
    </DietProviders>
  );
}

test('loads the current local day and preserves zero, unknown and estimated totals without coverage notes across real edits and deletion', async () => {
  const first = await saveMeal('a', known);
  const second = await saveMeal('b', {
    ...known,
    name: '점심',
    nutritionSource: 'ai_estimated',
    nutrientsPerServing: { ...emptyMealNutrients(), carbohydrateG: 4 },
    portion: 2,
  });
  await render(
    withDiet(<TodayMealsSection compact={false} onOpenDiet={jest.fn()} />),
  );
  expect(await amount('carbohydrateG').findByText('20 g')).toBeVisible();
  expect(amount('carbohydrateG').getByText('추정 포함')).toBeVisible();
  expect(amount('proteinG').getByText('0 g')).toBeVisible();
  expect(amount('proteinG').queryByText(/음식 2개 중 1개 기준/)).toBeNull();
  expect(amount('proteinG').queryByText('일부 기록')).toBeNull();
  expect(amount('fatG').getByText('- g')).toBeVisible();
  expect(amount('sugarsG').getByText('2 g')).toBeVisible();

  await act(async () => {
    await fixture.repository.updateMeal({
      ...second,
      menuItems: [{ ...second.menuItems[0]!, portion: 1 }],
    });
    fixture.session.changed();
  });
  expect(await amount('carbohydrateG').findByText('16 g')).toBeVisible();

  await act(async () => {
    await fixture.repository.deleteMeal(first.id, new Date().toISOString());
    await fixture.repository.deleteMeal(second.id, new Date().toISOString());
    fixture.session.changed();
  });
  expect(await amount('carbohydrateG').findByText('- g')).toBeVisible();
  expect(amount('proteinG').getByText('- g')).toBeVisible();
  expect(amount('fatG').getByText('- g')).toBeVisible();
  expect(amount('sugarsG').getByText('- g')).toBeVisible();
});

test('only an actual local day change causes a new load after foregrounding', async () => {
  jest.useFakeTimers({ now: new Date(2026, 11, 7, 23, 59, 59, 900) });
  const loadDay = jest.spyOn(fixture.repository, 'loadDay');
  const listen = jest.spyOn(AppState, 'addEventListener');
  await render(
    withDiet(<TodayMealsSection compact={false} onOpenDiet={jest.fn()} />),
  );
  await waitFor(() => expect(loadDay).toHaveBeenCalledTimes(1));
  expect(loadDay.mock.calls[0]?.[0]).toBe('2026-12-07');
  await act(async () => {
    const onStateChange = listen.mock.calls.find(
      ([event]) => event === 'change',
    )?.[1];
    onStateChange?.('active');
  });
  expect(loadDay).toHaveBeenCalledTimes(1);
  await act(async () => {
    await jest.advanceTimersByTimeAsync(100);
  });
  await waitFor(() => expect(loadDay).toHaveBeenCalledTimes(2));
  expect(loadDay.mock.calls[1]?.[0]).toBe('2026-12-08');
});

test('fit the pill for narrow or wide layouts, open the correct Diet date, and hand Add off exactly once', async () => {
  fixture.session.update({ date: '2026-12-01' });
  const view = await render(
    withDiet(
      <TodayMealsSection compact={false} onOpenDiet={prepare => prepare()} />,
    ),
  );
  const narrowPill = screen.getByRole('button', { name: '식단 추가' });
  expect(narrowPill).toHaveStyle({ alignSelf: 'stretch', borderRadius: 9999 });
  const open = screen.getByRole('button', { name: '식단 보기' });
  expect(hasDecorativeSymbol(narrowPill, 'plus')).toBe(true);
  expect(hasDecorativeSymbol(open, 'chevron.forward')).toBe(true);
  await fireEvent.press(open);
  expect(fixture.session.getState().date).toBe(today);
  expect(chooseAddPhotoSource).not.toHaveBeenCalled();

  fixture.enqueue([storedResult('b', `${today}T08:10:00`)]);
  function Entry() {
    const [showDiet, setShowDiet] = useState(false);
    return showDiet ? (
      <DietHomeRoute actions={fixture.actions} />
    ) : (
      <TodayMealsSection
        compact
        onOpenDiet={prepare => {
          prepare();
          setShowDiet(true);
        }}
      />
    );
  }
  await view.unmount();
  await render(withDiet(<Entry />));
  const pill = screen.getByRole('button', { name: '식단 추가' });
  expect(pill).toHaveStyle({ alignSelf: 'flex-end', borderRadius: 9999 });
  await fireEvent.press(pill);
  await waitFor(() =>
    expect(fixture.actions.push).toHaveBeenCalledWith('diet-meal'),
  );
  expect(chooseAddPhotoSource).toHaveBeenCalledTimes(1);
  expect(fixture.session.getState().pendingOverviewAdd).toBe(false);
  const id = fixture.session.getState().openMealId!;
  expect(await fixture.repository.readMeal(id)).not.toBeNull();
});

test('uses meal totals in the list and retains per-menu values in the editor', async () => {
  const meal = await saveMeal('a', { ...known, portion: 1.5 });
  const stored = await fixture.repository.readMeal(meal.id);
  if (!stored) throw new Error('Expected a persisted meal');
  await render(
    withDiet(
      <>
        <MealCard stored={stored} files={null} onOpen={() => {}} />
        <MealMenuEditor
          meal={stored.meal}
          disabled={false}
          onSave={async () => true}
        />
        <TodayMealsSection compact={false} onOpenDiet={() => {}} />
      </>,
    ),
  );
  for (const [key, label, value] of [
    ['carbohydrateG', '탄수화물', '18 g'],
    ['proteinG', '단백질', '0 g'],
    ['fatG', '지방', '- g'],
    ['sugarsG', '당류', '3 g'],
  ]) {
    const total = screen.getByTestId(`diet-meal-total-macro-${key}`);
    expect(within(total).getByText(label)).toBeVisible();
    expect(within(total).getByText(value)).toBeVisible();
    const cell = screen.getByTestId(`diet-detail-menu-nutrition-0-${key}`);
    expect(within(cell).getByText(value)).toBeVisible();
  }
  expect(screen.queryByTestId('diet-list-menu-nutrition-0')).toBeNull();
  expect(await amount('carbohydrateG').findByText('18 g')).toBeVisible();
});
