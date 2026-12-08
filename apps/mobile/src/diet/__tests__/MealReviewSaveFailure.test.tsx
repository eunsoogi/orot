import {
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { Alert } from 'react-native';
import { appColors } from '../../layout/appColors';
import { MealReviewRoute } from '../MealReviewRoute';
import { suggestMealDrafts } from '../mealRegistration';
import {
  DietProviders,
  dietScreenFixture,
} from '../testSupport/dietScreenSupport';
import { preparedPhoto } from '../testSupport/dietTestSupport';

/**
 * A failed save on the review screen keeps the person's meals for a retry, and leaving
 * afterwards discards only the photo files that no stored meal owns.
 */
jest.mock('../../navigation', () => ({
  useNavigationLeaveStateRegistration: jest.fn(),
}));

let fixture: Awaited<ReturnType<typeof dietScreenFixture>>;
let alertSpy: jest.SpyInstance;

beforeEach(async () => {
  fixture = await dietScreenFixture();
  alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
});

afterEach(() => {
  alertSpy.mockRestore();
  return fixture.close();
});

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

test('a failed save keeps the screen and the meals with an error', async () => {
  const list = photos();
  const drafts = suggestMealDrafts(list);
  fixture.session.update({
    review: { drafts, registered: 0, failures: [] },
  });
  const saveDrafts = jest
    .spyOn(fixture.repository, 'saveDrafts')
    .mockRejectedValueOnce(
      Object.assign(new Error('disk'), { savedMealIds: [] }),
    );
  await renderReview();
  await fireEvent.press(screen.getByTestId('diet-review-save'));

  expect(await screen.findByText('저장하지 못했어요.')).toBeVisible();
  expect(screen.getByTestId('diet-review-draft-0')).toBeVisible();
  expect(screen.getByTestId('diet-review-draft-1')).toBeVisible();
  expect(screen.getByTestId('diet-review-save')).toBeEnabled();
  expect(screen.getByTestId('diet-notice')).toHaveStyle({
    backgroundColor: appColors.dangerSurface,
  });
  expect(alertSpy).not.toHaveBeenCalled();
  expect(fixture.actions.onBack).not.toHaveBeenCalled();

  // The same meals can be saved again once the failure clears.
  await fireEvent.press(screen.getByTestId('diet-review-save'));
  await waitFor(() => expect(alertSpy).toHaveBeenCalled());
  expect(saveDrafts).toHaveBeenCalledTimes(2);
  expect(saveDrafts.mock.calls[1][0]).toEqual(drafts);
});

test('after a partial failure only the unsaved meals stay for a retry', async () => {
  const list = photos();
  fixture.session.update({
    review: { drafts: suggestMealDrafts(list), registered: 0, failures: [] },
  });
  jest
    .spyOn(fixture.repository, 'saveDrafts')
    .mockRejectedValueOnce(
      Object.assign(new Error('disk'), { savedMealIds: ['meal-first'] }),
    );
  await renderReview();
  await fireEvent.press(screen.getByTestId('diet-review-save'));

  expect(await screen.findByText('저장하지 못했어요.')).toBeVisible();
  expect(screen.getByTestId('diet-review-draft-0')).toBeVisible();
  expect(screen.queryByTestId('diet-review-draft-1')).toBeNull();
  expect(fixture.actions.onBack).not.toHaveBeenCalled();
});

// Stores the first draft, then fails the second with an ordinary database error by reusing
// the first meal id. Later calls use the real repository unchanged.
function failSecondDraftOnce() {
  const save = fixture.repository.saveDrafts.bind(fixture.repository);
  return jest
    .spyOn(fixture.repository, 'saveDrafts')
    .mockImplementationOnce((drafts, _newId, now) =>
      save(drafts, () => 'meal-first', now),
    );
}

test('retrying after a stored failure saves the remaining meal with its photo', async () => {
  const list = photos();
  fixture.session.update({
    review: { drafts: suggestMealDrafts(list), registered: 0, failures: [] },
  });
  failSecondDraftOnce();
  await renderReview();
  await fireEvent.press(screen.getByTestId('diet-review-save'));
  expect(await screen.findByText('저장하지 못했어요.')).toBeVisible();
  expect(screen.queryByTestId('diet-review-draft-1')).toBeNull();
  expect(fixture.files.size).toBe(3);

  await fireEvent.press(screen.getByTestId('diet-review-save'));
  await waitFor(() => expect(alertSpy).toHaveBeenCalled());
  const day = await fixture.repository.loadDay('2026-12-07', {
    from: '2026-12-07',
    to: '2026-12-07',
  });
  expect(day.meals.map(stored => stored.photos.map(photo => photo.id))).toEqual(
    [[list[0]!.id, list[1]!.id], [list[2]!.id]],
  );
  expect([...fixture.files].sort()).toEqual(list.map(photo => photo.id).sort());
});

test('leaving after a failed save discards only the unsaved photo files', async () => {
  const list = photos();
  fixture.session.update({
    review: { drafts: suggestMealDrafts(list), registered: 0, failures: [] },
  });
  failSecondDraftOnce();
  const view = await renderReview();
  await fireEvent.press(screen.getByTestId('diet-review-save'));
  expect(await screen.findByText('저장하지 못했어요.')).toBeVisible();

  await view.unmount();
  // The stored meal keeps its photos; only the unsaved meal's file goes.
  await waitFor(() =>
    expect([...fixture.files].sort()).toEqual(
      [list[0]!.id, list[1]!.id].sort(),
    ),
  );
  const stored = await fixture.repository.readMeal('meal-first');
  expect(stored?.photos.map(photo => photo.id)).toEqual([
    list[0]!.id,
    list[1]!.id,
  ]);
});
