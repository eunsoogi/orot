import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { Alert, type AlertButton } from 'react-native';
import type { NavigationLeaveState } from '../../navigation/navigationLeaveGuard';
import { MealReviewRoute } from '../MealReviewRoute';
import { suggestMealDrafts } from '../mealRegistration';
import {
  DietProviders,
  dietScreenFixture,
} from '../testSupport/dietScreenSupport';
import { preparedPhoto } from '../testSupport/dietTestSupport';

// Keeps the latest registered leave state so a test can check what the leave guard would see.
let mockLeaveState: NavigationLeaveState | null = null;
jest.mock('../../navigation', () => ({
  useNavigationLeaveStateRegistration: (state: NavigationLeaveState) => {
    mockLeaveState = state;
  },
}));

let fixture: Awaited<ReturnType<typeof dietScreenFixture>>;
let alertSpy: jest.SpyInstance;

beforeEach(async () => {
  mockLeaveState = null;
  fixture = await dietScreenFixture();
  // Mirrors the navigation leave guard: going back is refused while the screen says it cannot leave.
  fixture.actions.onBack.mockImplementation(
    async () =>
      mockLeaveState?.canLeave !== false &&
      !mockLeaveState?.hasOngoingOperation,
  );
  alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
});

afterEach(() => {
  alertSpy.mockRestore();
  return fixture.close();
});

function savedAlertConfirm(): AlertButton {
  expect(alertSpy).toHaveBeenCalledTimes(1);
  const [title, message, buttons] = alertSpy.mock.calls[0];
  expect(title).toBe('식단을 저장했어요');
  expect(message).toBe('확인을 누르면 식단 목록으로 돌아가요.');
  const confirm = (buttons as AlertButton[])[0];
  expect(confirm.text).toBe('확인');
  return confirm;
}

async function storedPhotoCounts() {
  const day = await fixture.repository.loadDay('2026-12-07', {
    from: '2026-12-07',
    to: '2026-12-07',
  });
  return day.meals.map(stored => stored.photos.length);
}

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
  await waitFor(() => expect(alertSpy).toHaveBeenCalled());
  expect(await storedPhotoCounts()).toEqual([2, 1]);
  expect(fixture.session.getState().review).toBeNull();
  // The screen waits for the person to confirm before it returns to the 식단 list.
  expect(fixture.actions.onBack).not.toHaveBeenCalled();
  expect(screen.getByTestId('diet-review-save')).toBeDisabled();

  await act(async () => savedAlertConfirm().onPress?.());
  await waitFor(() => expect(fixture.actions.onBack).toHaveBeenCalledTimes(1));
  await expect(fixture.actions.onBack.mock.results[0].value).resolves.toBe(
    true,
  );
});

test('repeated taps on save store the meals only once', async () => {
  const list = photos();
  fixture.session.update({
    review: { drafts: suggestMealDrafts(list), registered: 0, failures: [] },
  });
  const saveDrafts = jest.spyOn(fixture.repository, 'saveDrafts');
  await renderReview();
  const button = screen.getByTestId('diet-review-save');
  // Three taps before React re-renders the busy button.
  await fireEvent.press(button);
  await fireEvent.press(button);
  await fireEvent.press(button);
  await waitFor(() => expect(alertSpy).toHaveBeenCalled());
  await fireEvent.press(screen.getByTestId('diet-review-save'));

  expect(saveDrafts).toHaveBeenCalledTimes(1);
  expect(await storedPhotoCounts()).toEqual([2, 1]);
  await act(async () => savedAlertConfirm().onPress?.());
  await waitFor(() => expect(fixture.actions.onBack).toHaveBeenCalledTimes(1));
});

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
