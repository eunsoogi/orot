import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { searchLocalMealFoods } from '../localMealFoodSearch';
import { MealFoodSearchPanel } from '../MealFoodSearchPanel';
import { searchMealFoods } from '../mealFoodSearch';
import { manualFoodReferenceFixture } from '../testSupport/manualFoodReferenceFixture';

jest.mock('../localMealFoodSearch', () => ({
  searchLocalMealFoods: jest.fn(),
}));

test.each(['new query', 'clear', 'unmount'] as const)(
  'latest manual search cancels old keyword-to-similarity work on %s',
  async transition => {
    const f = await manualFoodReferenceFixture();
    let release!: () => void;
    const held = new Promise<void>(resolve => {
      release = resolve;
    });
    let announce!: () => void;
    const reached = new Promise<void>(resolve => {
      announce = resolve;
    });
    const old = '김찌찌개';
    const latest = '라떼';
    let previous!: Promise<unknown>;
    const keyword = jest.spyOn(f.search, 'search');
    keyword.mockImplementationOnce(async (query, options) => {
      announce();
      await held;
      return f.ref.search(query, options);
    });
    const fuzzy = jest.spyOn(f.search, 'searchSimilar');
    jest
      .mocked(searchLocalMealFoods)
      .mockImplementation((query, filter, signal) => {
        const pending = searchMealFoods(f.sources, query, filter, signal);
        if (query === old) previous = pending;
        return pending;
      });
    const view = await render(
      <MealFoodSearchPanel
        disabled={false}
        onChoose={jest.fn()}
        onNameOnly={jest.fn()}
        onDirect={jest.fn()}
        onCustomEdit={jest.fn()}
      />,
    );
    const input = () => screen.getByTestId('diet-food-search-input');
    try {
      await fireEvent.changeText(input(), old);
      await reached;
      if (transition === 'unmount') await view.unmount();
      else
        await fireEvent.changeText(
          input(),
          transition === 'clear' ? '' : latest,
        );
      await act(async () => {
        release();
        await previous;
      });
      expect(fuzzy.mock.calls.map(([query]) => query)).not.toContain(old);
      if (transition !== 'unmount') {
        expect(screen.queryByText('김치찌개')).toBeNull();
        if (transition === 'new query')
          expect(await screen.findByText('라떼')).toBeVisible();
        else expect(screen.queryByText('라떼')).toBeNull();
      }
    } finally {
      release();
      await previous;
      f.db.close();
    }
  },
);
