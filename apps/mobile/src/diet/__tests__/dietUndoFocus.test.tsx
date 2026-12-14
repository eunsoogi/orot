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
import { DIET_UNDO_MS, startMealUndo, undoMealDelete } from '../dietUndo';
import { mealPhotoNative } from '../mealPhotoNative';
import {
  DietProviders,
  dietScreenFixture,
} from '../testSupport/dietScreenSupport';
import { preparedPhoto } from '../testSupport/dietTestSupport';
import { FakeStackScreen } from '../testSupport/fakeStackScreen';

jest.mock('../../navigation', () => ({
  useNavigationLeaveStateRegistration: jest.fn(),
}));
jest.mock('../dietSession', () => ({
  ...jest.requireActual('../dietSession'),
  localDateKey: () => '2026-12-07',
}));
jest.mock('../mealPhotoNative', () => ({
  ...jest.requireActual('../mealPhotoNative'),
  mealPhotoNative: jest.fn(),
}));

let fixture: Awaited<ReturnType<typeof dietScreenFixture>>;
let focus: jest.SpyInstance;
let announce: jest.SpyInstance;

beforeEach(async () => {
  fixture = await dietScreenFixture('2026-12-07');
  jest.mocked(mealPhotoNative).mockReturnValue(fixture.native);
  focus = jest
    .spyOn(AccessibilityInfo, 'sendAccessibilityEvent')
    .mockImplementation(() => {});
  announce = jest
    .spyOn(AccessibilityInfo, 'announceForAccessibility')
    .mockImplementation(() => {});
});

afterEach(() => {
  fixture.close();
  focus.mockRestore();
  announce.mockRestore();
  jest.useRealTimers();
});

async function saveMeal(capturedAt: string, digit: string) {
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

/** Renders the home with one meal on 2026-12-07, deletes it, and waits for the bar. */
async function deleteOnHome() {
  const mealId = await saveMeal('2026-12-07T03:34:10.000Z', 'a');
  await render(
    <DietProviders repository={fixture.repository} session={fixture.session}>
      <DietHomeRoute actions={fixture.actions} />
    </DietProviders>,
  );
  await screen.findByTestId(`diet-meal-card-${mealId}`);
  focus.mockClear();
  await deleteAgain(mealId);
  return mealId;
}

async function deleteAgain(mealId: string) {
  await fixture.repository.deleteMeal(mealId, '2026-12-07T06:00:00.000Z');
  await act(async () =>
    startMealUndo(fixture.session, fixture.repository, mealId),
  );
  await screen.findByTestId('diet-undo-bar');
}

function focusedTestId() {
  expect(focus).toHaveBeenLastCalledWith(expect.anything(), 'focus');
  return (focus.mock.lastCall?.[0] as { props: { testID?: string } }).props
    .testID;
}

test('each deletion moves VoiceOver to the undo button, which speaks the result once', async () => {
  const first = await deleteOnHome();
  expect(focus).toHaveBeenCalledTimes(1);
  expect(focusedTestId()).toBe('diet-undo');
  expect(screen.getByTestId('diet-undo')).toHaveAccessibleName(
    '식사를 지웠어요. 실행 취소',
  );
  const second = await saveMeal('2026-12-07T08:00:00.000Z', 'b');
  await act(async () => fixture.session.changed());
  await screen.findByTestId(`diet-meal-card-${second}`);
  await deleteAgain(second);
  expect(focus).toHaveBeenCalledTimes(2);
  expect(focusedTestId()).toBe('diet-undo');
  // Focus on the button speaks its label, so nothing is announced on top of it.
  expect(announce).not.toHaveBeenCalled();
  expect(first).not.toBe(second);
});

test('when the undo period ends, VoiceOver moves to the home title', async () => {
  jest.useFakeTimers({
    doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask'],
  });
  await deleteOnHome();
  await act(async () => {
    jest.advanceTimersByTime(DIET_UNDO_MS);
  });
  await waitFor(() => expect(screen.queryByTestId('diet-undo-bar')).toBeNull());
  await waitFor(() => expect(focusedTestId()).toBe('diet-title'));
  expect(focus).toHaveBeenCalledTimes(2);
  expect(announce).not.toHaveBeenCalled();
});

test('undo moves VoiceOver to the restored meal card', async () => {
  const mealId = await deleteOnHome();
  await fireEvent.press(screen.getByTestId('diet-undo'));
  await screen.findByTestId(`diet-meal-card-${mealId}`);
  await waitFor(() => expect(focusedTestId()).toBe(`diet-meal-card-${mealId}`));
  expect(focus).toHaveBeenCalledTimes(2);
});

test('undo of a meal from another day moves VoiceOver to the home title', async () => {
  const mealId = await deleteOnHome();
  await act(async () => fixture.session.update({ date: '2026-12-06' }));
  await fireEvent.press(await screen.findByTestId('diet-undo'));
  await waitFor(() => expect(screen.queryByTestId('diet-undo-bar')).toBeNull());
  expect(await fixture.repository.readMeal(mealId)).not.toBeNull();
  await waitFor(() => expect(focusedTestId()).toBe('diet-title'));
  expect(
    focus.mock.calls.some(
      ([host]) =>
        (host as { props: { testID?: string } }).props.testID ===
        `diet-meal-card-${mealId}`,
    ),
  ).toBe(false);
});

test('a home under another screen moves focus to undo once it is back on top', async () => {
  const mealId = await saveMeal('2026-12-07T03:34:10.000Z', 'a');
  const home = (onTop: boolean) => (
    <DietProviders repository={fixture.repository} session={fixture.session}>
      <FakeStackScreen onTop={onTop}>
        <DietHomeRoute actions={fixture.actions} />
      </FakeStackScreen>
    </DietProviders>
  );
  const view = await render(home(false));
  await screen.findByTestId(`diet-meal-card-${mealId}`, {
    includeHiddenElements: true,
  });
  focus.mockClear();
  // As from the meal detail: the delete lands while the detail still covers the home.
  await fixture.repository.deleteMeal(mealId, '2026-12-07T06:00:00.000Z');
  await act(async () =>
    startMealUndo(fixture.session, fixture.repository, mealId),
  );
  await screen.findByTestId('diet-undo-bar', { includeHiddenElements: true });
  expect(focus).not.toHaveBeenCalled();

  await view.rerender(home(true));
  await waitFor(() => expect(focus).toHaveBeenCalledTimes(1));
  expect(focusedTestId()).toBe('diet-undo');
  // Covering and showing the home again does not repeat the move.
  await view.rerender(home(false));
  await view.rerender(home(true));
  expect(focus).toHaveBeenCalledTimes(1);
  expect(announce).not.toHaveBeenCalled();
});

test('failed Undo stays retryable only until the original deletion deadline', async () => {
  jest.useFakeTimers({
    doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask'],
  });
  const mealId = await deleteOnHome();
  const restore = jest
    .spyOn(fixture.repository, 'undoDelete')
    .mockRejectedValueOnce(new Error('Synthetic write failed'));
  await act(async () => {
    jest.advanceTimersByTime(DIET_UNDO_MS - 1);
    expect(await undoMealDelete(fixture.session, fixture.repository)).toBe(
      false,
    );
  });
  expect(fixture.session.getState().pendingUndoMealId).toBe(mealId);
  const commit = jest.spyOn(fixture.repository, 'commitDelete');
  await act(async () => {
    jest.advanceTimersByTime(1);
  });
  expect(fixture.session.getState().pendingUndoMealId).toBeNull();
  expect(commit).toHaveBeenCalledTimes(1);
  expect(commit).toHaveBeenCalledWith(mealId);
  expect(await undoMealDelete(fixture.session, fixture.repository)).toBe(false);
  expect(restore).toHaveBeenCalledTimes(1);
});

test('only the deleting repository can restore the active Undo offer', async () => {
  const mealId = await deleteOnHome();
  const restore = jest.spyOn(fixture.repository, 'undoDelete');
  const successor = { ...fixture.repository };
  expect(await undoMealDelete(fixture.session, successor)).toBe(false);
  expect(restore).not.toHaveBeenCalled();
  expect(fixture.session.getState().pendingUndoMealId).toBe(mealId);
  await act(async () => {
    expect(await undoMealDelete(fixture.session, fixture.repository)).toBe(
      true,
    );
  });
  expect(restore).toHaveBeenCalledTimes(1);
  expect(fixture.session.getState().pendingUndoMealId).toBeNull();
  expect((await fixture.repository.readMeal(mealId))?.deletedAt).toBeNull();
});
