import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { deferred } from '../../../test-support/deferred';
import { searchLocalMealFoods } from '../localMealFoodSearch';
import { MealFoodSearchPanel } from '../MealFoodSearchPanel';
import { searchMealFoods } from '../mealFoodSearch';
import { manualFoodReferenceFixture } from '../testSupport/manualFoodReferenceFixture';

jest.mock('../localMealFoodSearch', () => ({
  searchLocalMealFoods: jest.fn(),
}));

type Results = Awaited<ReturnType<typeof searchLocalMealFoods>>;

test('a filter keeps the last list, words and only the latest answer while it searches', async () => {
  const f = await manualFoodReferenceFixture();
  const found = await searchMealFoods(
    f.sources,
    '라떼',
    'all',
    new AbortController().signal,
  );
  expect(found.length).toBeGreaterThan(0);
  const dish = deferred<Results>();
  const raw = deferred<Results>();
  const search = jest.mocked(searchLocalMealFoods);
  search
    .mockResolvedValueOnce(found)
    .mockReturnValueOnce(dish.promise)
    .mockReturnValueOnce(raw.promise)
    .mockReturnValue(deferred<Results>().promise);
  const choose = jest.fn();
  try {
    await render(
      <MealFoodSearchPanel
        disabled={false}
        onChoose={choose}
        onNameOnly={jest.fn()}
        onDirect={jest.fn()}
        onCustomEdit={jest.fn()}
      />,
    );
    const input = screen.getByTestId('diet-food-search-input');
    const searching = () => screen.queryByText('음식을 찾는 중');
    const empty = () => screen.queryByText(/찾지 못|없어요/);
    await fireEvent.changeText(input, '라떼');
    expect(searching()).toBeNull();
    const count = screen.getAllByRole('button').length;
    await fireEvent.press(screen.getByTestId('diet-food-filter-dish'));
    await fireEvent.press(screen.getByTestId('diet-food-filter-raw'));
    expect(screen.getAllByRole('button')).toHaveLength(count);
    expect(searching()).toBeNull();
    expect(input.props.value).toBe('라떼');
    // The superseded filter may still answer, but never replaces the list.
    await act(async () => dish.resolve([]));
    expect(screen.getAllByRole('button')).toHaveLength(count);
    expect(empty()).toBeNull();
    await act(async () => raw.resolve([]));
    expect(screen.getAllByRole('button').length).toBeLessThan(count);
    // New words never reuse the list of other words.
    await fireEvent.changeText(input, '김치');
    expect(searching()).not.toBeNull();
  } finally {
    f.db.close();
  }
});
