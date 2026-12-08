import { AccessibilityInfo } from 'react-native';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { DietHomeRoute } from '../DietHomeRoute';
import { mealIdsFor } from '../dietRegistration';
import { DIET_UNDO_MS, startMealUndo } from '../dietUndo';
import { mealPhotoNative } from '../mealPhotoNative';
import {
  DietProviders,
  dietScreenFixture,
} from '../testSupport/dietScreenSupport';
import { preparedPhoto, storedResult } from '../testSupport/dietTestSupport';

jest.mock('../../navigation', () => ({
  useNavigationLeaveStateRegistration: jest.fn(),
}));
jest.mock('../dietPrompts', () => ({
  chooseAddPhotoSource: jest.fn(async () => 'album'),
  askForAnotherShot: jest.fn(async () => false),
  explainCameraDenied: jest.fn(async () => false),
  confirmMealDeletion: jest.fn(async () => true),
}));
let mockToday = '2026-12-07';
jest.mock('../dietSession', () => ({
  ...jest.requireActual('../dietSession'),
  localDateKey: () => mockToday,
}));
jest.mock('../mealPhotoNative', () => ({
  ...jest.requireActual('../mealPhotoNative'),
  mealPhotoNative: jest.fn(),
}));

let fixture: Awaited<ReturnType<typeof dietScreenFixture>>;

beforeEach(async () => {
  mockToday = '2026-12-07';
  fixture = await dietScreenFixture('2026-12-07');
  jest.mocked(mealPhotoNative).mockReturnValue(fixture.native);
});

afterEach(() => {
  fixture.close();
  jest.useRealTimers();
});

async function saveMeal(capturedAt = '2026-12-07T03:34:10.000Z', digit = 'a') {
  const photo = preparedPhoto(digit, capturedAt);
  fixture.store(photo.id);
  const drafts = [{ key: photo.id, photos: [photo] }];
  await fixture.repository.saveDrafts(
    drafts,
    mealIdsFor(drafts),
    '2026-12-07T05:00:00.000Z',
  );
  return `meal-${photo.id}`;
}

function renderHome() {
  return render(
    <DietProviders repository={fixture.repository} session={fixture.session}>
      <DietHomeRoute actions={fixture.actions} />
    </DietProviders>,
  );
}

test('shows the first-use state before any meal is recorded', async () => {
  await renderHome();
  expect(
    await screen.findByText('먹은 것을 사진으로 남겨 보세요.'),
  ).toBeVisible();
  // iOS prints the weekday as "(월)"; Node's ICU data may leave out the parentheses.
  expect(screen.getByTestId('diet-date-heading')).toHaveTextContent(
    /^2026년 12월 7일 \(?월\)? · 오늘$/,
  );
  expect(screen.queryByTestId('diet-date-today')).toBeNull();
});

test('marks days with meals and shows an empty day elsewhere', async () => {
  mockToday = '2026-12-09';
  fixture.session.update({ date: '2026-12-09' });
  await saveMeal('2026-12-08T03:00:00.000Z');
  await renderHome();
  expect(await screen.findByText('이날 기록한 식사가 없어요.')).toBeVisible();
  expect(
    screen.getByTestId('diet-week-day-2026-12-08').props.accessibilityLabel,
  ).toMatch(/^2026년 12월 8일 \(?화\)?, 기록 있음$/);
  expect(
    screen.getByTestId('diet-week-day-2026-12-10').props.accessibilityState,
  ).toEqual({ selected: false, disabled: true });
  // A 320pt phone scrolls the strip instead of shrinking days below 44pt.
  expect(screen.getByTestId('diet-week-day-2026-12-08')).toHaveStyle({
    minWidth: 44,
  });
  await fireEvent.press(screen.getByTestId('diet-week-day-2026-12-08'));
  expect(await screen.findByTestId('diet-meals')).toBeVisible();
  expect(screen.getByTestId('diet-date-today')).toBeVisible();
});

test('lists a meal card with one spoken summary and opens its detail', async () => {
  const mealId = await saveMeal();
  await renderHome();
  const card = await screen.findByTestId(`diet-meal-card-${mealId}`);
  expect(card.props.accessibilityLabel).toMatch(
    /^점심, (오후|PM) 12:34, 사진 1장$/,
  );
  await fireEvent.press(card);
  expect(fixture.session.getState().openMealId).toBe(mealId);
  expect(fixture.actions.push).toHaveBeenCalledWith('diet-meal');
});

test('one album photo is saved at once and its detail opens', async () => {
  await renderHome();
  await screen.findByTestId('diet-empty');
  fixture.enqueue([storedResult('b', '2026-12-07T08:10:00')]);
  await fireEvent.press(screen.getByTestId('diet-add'));
  await waitFor(() =>
    expect(fixture.actions.push).toHaveBeenCalledWith('diet-meal'),
  );
  const mealId = fixture.session.getState().openMealId!;
  expect((await fixture.repository.readMeal(mealId))?.meal.slot).toBe(
    'breakfast',
  );
});

test('the add button keeps a 44pt native frame', async () => {
  await renderHome();
  await screen.findByTestId('diet-empty');
  expect(screen.getByTestId('diet-add')).toHaveStyle({ width: 44, height: 44 });
});

test('undo restores a deleted meal and the deletion commits when the period ends', async () => {
  const mealId = await saveMeal();
  await renderHome();
  await screen.findByTestId(`diet-meal-card-${mealId}`);
  // Deleting happens after launch recovery, as it does from the meal detail.
  await fixture.repository.deleteMeal(mealId, '2026-12-07T06:00:00.000Z');
  await act(async () =>
    startMealUndo(fixture.session, fixture.repository, mealId),
  );
  expect(await screen.findByText('식사를 지웠어요.')).toBeVisible();
  expect(screen.queryByTestId(`diet-meal-card-${mealId}`)).toBeNull();
  await fireEvent.press(screen.getByTestId('diet-undo'));
  expect(await screen.findByTestId(`diet-meal-card-${mealId}`)).toBeVisible();

  jest.useFakeTimers({
    doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask'],
  });
  await fixture.repository.deleteMeal(mealId, '2026-12-07T06:00:01.000Z');
  await act(async () =>
    startMealUndo(fixture.session, fixture.repository, mealId),
  );
  await screen.findByTestId('diet-undo-bar');
  await act(async () => {
    jest.advanceTimersByTime(DIET_UNDO_MS);
  });
  await waitFor(async () =>
    expect(await fixture.repository.readMeal(mealId)).toBeNull(),
  );
  expect(screen.queryByTestId('diet-undo-bar')).toBeNull();
});

test('VoiceOver hears each deletion as soon as it happens', async () => {
  const announce = jest
    .spyOn(AccessibilityInfo, 'announceForAccessibility')
    .mockImplementation(() => {});
  // React Native already mocks this function; drop calls from earlier tests.
  announce.mockClear();
  const first = await saveMeal();
  const second = await saveMeal('2026-12-07T08:00:00.000Z', 'b');
  await renderHome();
  await screen.findByTestId(`diet-meal-card-${second}`);
  for (const mealId of [first, second]) {
    await fixture.repository.deleteMeal(mealId, '2026-12-07T06:00:00.000Z');
    await act(async () =>
      startMealUndo(fixture.session, fixture.repository, mealId),
    );
  }
  await screen.findByTestId('diet-undo-bar');
  expect(announce.mock.calls).toEqual([
    ['식사를 지웠어요. 실행 취소'],
    ['식사를 지웠어요. 실행 취소'],
  ]);
  announce.mockRestore();
});

test('leaving the home screen neither stops nor restarts the undo period', async () => {
  const mealId = await saveMeal();
  const view = await renderHome();
  await screen.findByTestId(`diet-meal-card-${mealId}`);
  jest.useFakeTimers({
    doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask'],
  });
  await fixture.repository.deleteMeal(mealId, '2026-12-07T06:00:00.000Z');
  await act(async () =>
    startMealUndo(fixture.session, fixture.repository, mealId),
  );
  await screen.findByTestId('diet-undo-bar');
  await view.unmount();
  jest.advanceTimersByTime(DIET_UNDO_MS - 1);
  await renderHome();
  expect(screen.getByTestId('diet-undo-bar')).toBeVisible();
  await act(async () => {
    jest.advanceTimersByTime(1);
  });
  await waitFor(async () =>
    expect(await fixture.repository.readMeal(mealId)).toBeNull(),
  );
  expect(screen.queryByTestId('diet-undo-bar')).toBeNull();
});

test('a failed load offers retry', async () => {
  const loadDay = jest
    .spyOn(fixture.repository, 'loadDay')
    .mockRejectedValueOnce(new Error('locked'));
  await renderHome();
  expect(await screen.findByText('식단을 불러오지 못했어요.')).toBeVisible();
  await fireEvent.press(screen.getByTestId('diet-retry'));
  expect(await screen.findByTestId('diet-empty')).toBeVisible();
  expect(loadDay).toHaveBeenCalledTimes(2);
});
