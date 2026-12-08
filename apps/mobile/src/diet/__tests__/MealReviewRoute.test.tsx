import {
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { MealReviewRoute } from '../MealReviewRoute';
import { suggestMealDrafts } from '../mealRegistration';
import {
  DietProviders,
  dietScreenFixture,
} from '../testSupport/dietScreenSupport';
import { preparedPhoto } from '../testSupport/dietTestSupport';

jest.mock('../../navigation', () => ({
  useNavigationLeaveStateRegistration: jest.fn(),
}));

let fixture: Awaited<ReturnType<typeof dietScreenFixture>>;

beforeEach(async () => {
  fixture = await dietScreenFixture();
});

afterEach(() => fixture.close());

function photos() {
  const list = [
    preparedPhoto('a', '2026-12-07T03:00:00.000Z'),
    preparedPhoto('b', '2026-12-07T03:10:00.000Z'),
    preparedPhoto('c', '2026-12-07T10:00:00.000Z'),
  ];
  fixture.store(...list.map(photo => photo.id));
  return list;
}

function renderReview() {
  return render(
    <DietProviders repository={fixture.repository} session={fixture.session}>
      <MealReviewRoute actions={fixture.actions} />
    </DietProviders>,
  );
}

test('splits and merges suggested meals, then saves them', async () => {
  const list = photos();
  fixture.session.update({
    review: {
      drafts: suggestMealDrafts(list),
      registered: 1,
      failures: ['too_large'],
    },
  });
  await renderReview();
  expect(screen.getByText('이미 등록한 사진 1장은 뺐어요.')).toBeVisible();
  expect(
    screen.getByText('20MB가 넘는 사진은 등록할 수 없어요.'),
  ).toBeVisible();
  expect(screen.getByTestId('diet-review-draft-1')).toBeVisible();
  expect(screen.queryByTestId('diet-review-draft-2')).toBeNull();

  await fireEvent.press(screen.getByTestId('diet-review-split-0-1'));
  expect(screen.getByTestId('diet-review-draft-2')).toBeVisible();
  await fireEvent.press(screen.getByTestId('diet-review-merge-1'));
  expect(screen.queryByTestId('diet-review-draft-2')).toBeNull();

  await fireEvent.press(screen.getByTestId('diet-review-save'));
  await waitFor(() => expect(fixture.actions.onBack).toHaveBeenCalled());
  const day = await fixture.repository.loadDay('2026-12-07', {
    from: '2026-12-07',
    to: '2026-12-07',
  });
  expect(day.meals.map(stored => stored.photos.length)).toEqual([2, 1]);
  expect(fixture.session.getState().review).toBeNull();
});

test('leaving without saving discards the new photo files', async () => {
  const list = photos();
  fixture.session.update({
    review: { drafts: suggestMealDrafts(list), registered: 0, failures: [] },
  });
  const view = await renderReview();
  await screen.findByTestId('diet-review-draft-0');
  await view.unmount();
  await waitFor(() => expect(fixture.files.size).toBe(0));
  expect(fixture.session.getState().review).toBeNull();
});
