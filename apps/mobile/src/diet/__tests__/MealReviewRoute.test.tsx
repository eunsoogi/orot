import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react-native';
import { Alert, type AlertButton } from 'react-native';
import type { NavigationLeaveState } from '../../navigation/navigationLeaveGuard';
import { MealReviewRoute } from '../MealReviewRoute';
import { suggestMealDrafts, type MealDraft } from '../mealRegistration';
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
  expect(title).toMatch(/^식사 \d+개를 저장했어요\.$/);
  // Menu analysis is off in these tests, so the alert adds no line about menus.
  expect(message).toBeUndefined();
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

function seedReview(drafts: readonly MealDraft[]) {
  fixture.session.update({
    review: {
      drafts,
      registered: 0,
      failures: [],
    },
  });
}

function renderReview() {
  return render(
    <DietProviders repository={fixture.repository} session={fixture.session}>
      <MealReviewRoute actions={fixture.actions} />
    </DietProviders>,
  );
}

test.each([288, 440])(
  'uses the Diet card at %spt and splits and merges before saving',
  async width => {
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

    expect(screen.queryByText(/^식사 [12]$/u)).toBeNull();
    expect(screen.queryByText('앞 식사와 합치기')).toBeNull();
    const first = within(screen.getByTestId('diet-review-draft-0'));
    const hidden = { includeHiddenElements: true };
    const sharedPhoto = first.getByTestId('diet-meal-card-photo-area', hidden);
    expect(sharedPhoto).toHaveStyle({ aspectRatio: 4 / 3, width: '100%' });
    await fireEvent(sharedPhoto, 'layout', {
      nativeEvent: { layout: { width, height: (width * 3) / 4 } },
    });
    expect(first.getByTestId('diet-meal-card-time', hidden)).toBeTruthy();
    if (width === 288) {
      const swipe = first.getByTestId('diet-meal-card-pager', hidden);
      await fireEvent(swipe, 'scrollBeginDrag');
      await fireEvent(swipe, 'momentumScrollEnd', {
        nativeEvent: {
          contentOffset: { x: width },
          layoutMeasurement: { width },
        },
      });
    } else {
      await fireEvent(
        first.getByTestId('diet-review-photo-pager-0'),
        'accessibilityAction',
        {
          nativeEvent: { actionName: 'nextPhoto' },
        },
      );
    }
    await fireEvent.press(
      screen.getByRole('button', { name: '이 사진부터 나누기' }),
    );
    expect(screen.getByTestId('diet-review-draft-2')).toBeVisible();
    const merge = screen.getByTestId('diet-review-merge-1');
    expect(merge).toHaveStyle({ width: 44, height: 44 });
    expect(merge).toHaveAccessibleName('두 식사 합치기');
    await fireEvent.press(merge);
    expect(screen.queryByTestId('diet-review-draft-2')).toBeNull();

    await fireEvent.press(screen.getByTestId('diet-review-save'));
    await waitFor(() => expect(alertSpy).toHaveBeenCalled());
    expect(await storedPhotoCounts()).toEqual([2, 1]);
    expect(fixture.session.getState().review).toBeNull();
    // The screen waits for the person to confirm before it returns to the 식단 list.
    expect(fixture.actions.onBack).not.toHaveBeenCalled();
    expect(screen.getByTestId('diet-review-save')).toBeDisabled();

    await act(async () => savedAlertConfirm().onPress?.());
    await waitFor(() =>
      expect(fixture.actions.onBack).toHaveBeenCalledTimes(1),
    );
    await expect(fixture.actions.onBack.mock.results[0].value).resolves.toBe(
      true,
    );
  },
);

test('repeated taps on save store the meals only once', async () => {
  seedReview(suggestMealDrafts(photos()));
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

test('leaving without saving discards the new photo files', async () => {
  seedReview(suggestMealDrafts(photos()));
  const view = await renderReview();
  await screen.findByTestId('diet-review-draft-0');
  await view.unmount();
  await waitFor(() => expect(fixture.files.size).toBe(0));
  expect(fixture.session.getState().review).toBeNull();
});

test('the already-registered link replaces the review with that meal', async () => {
  seedReview(suggestMealDrafts(photos()));
  jest.spyOn(fixture.repository, 'saveDrafts').mockResolvedValueOnce({
    status: 'already_registered',
    mealId: 'meal-earlier',
    savedMealIds: [],
  });
  await renderReview();
  await fireEvent.press(screen.getByTestId('diet-review-save'));
  await fireEvent.press(await screen.findByTestId('diet-notice-open-existing'));
  // The review is done, so Back from the meal goes to the 식단 home, not to the review.
  expect(fixture.actions.replace).toHaveBeenCalledWith('diet-meal');
  expect(fixture.actions.push).not.toHaveBeenCalled();
  expect(fixture.session.getState().openMealId).toBe('meal-earlier');
});

test('a stale merge callback does not adopt the next pair and same-frame save uses the exact edit', async () => {
  const list = photos();
  seedReview(list.map(photo => ({ key: photo.id, photos: [photo] })));
  await renderReview();
  const oldMerge = screen.getByTestId('diet-review-merge-1').props.onPress;
  const save = screen.getByTestId('diet-review-save');
  await act(async () => {
    oldMerge();
    oldMerge();
    expect(screen.getAllByTestId(/^diet-review-draft-/u)).toHaveLength(3);
    await fireEvent.press(save);
  });
  await waitFor(() => expect(alertSpy).toHaveBeenCalledTimes(1));
  expect(await storedPhotoCounts()).toEqual([2, 1]);
});

test('a lone meal has no merge button', async () => {
  seedReview([{ key: 'lone', photos: photos().slice(0, 2) }]);
  await renderReview();
  expect(screen.queryByRole('button', { name: '두 식사 합치기' })).toBeNull();
});

test('photos taken together stay one meal of 100, and a split meal merges back', async () => {
  const list = Array.from({ length: 100 }, (_, index) => ({
    ...preparedPhoto('0', '2026-12-07T03:00:00.000Z'),
    contentHash: `sha256:${String(index).padStart(64, '0')}`,
  }));
  fixture.store(...list.map(photo => photo.id));
  expect(suggestMealDrafts(list)).toHaveLength(1);
  seedReview([
    { key: list[0]!.id, photos: list.slice(0, 60) },
    { key: list[60]!.id, photos: list.slice(60) },
  ]);
  await renderReview();
  await fireEvent.press(screen.getByRole('button', { name: '두 식사 합치기' }));
  await fireEvent.press(screen.getByTestId('diet-review-save'));
  await waitFor(async () => expect(await storedPhotoCounts()).toEqual([100]));
});
