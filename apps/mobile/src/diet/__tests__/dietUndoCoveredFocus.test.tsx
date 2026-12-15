import { act, render, screen, waitFor } from '@testing-library/react-native';
import { useSyncExternalStore } from 'react';
import { AccessibilityInfo } from 'react-native';
import {
  createNativeRemovalView,
  NativeRemovalViewContext,
} from '../../navigation/navigationNativeRemovalView';
import { DietHomeRoute } from '../DietHomeRoute';
import { mealIdsFor } from '../dietRegistration';
import { DIET_UNDO_MS, startMealUndo } from '../dietUndo';
import { useDietUndoRemovalFocus } from '../dietUndoRemovalFocus';
import { mealPhotoNative } from '../mealPhotoNative';
import {
  DietProviders,
  dietScreenFixture,
} from '../testSupport/dietScreenSupport';
import { preparedPhoto } from '../testSupport/dietTestSupport';
import { FakeStackScreen } from '../testSupport/fakeStackScreen';
import { useDietUndoFocus } from '../useDietUndoFocus';

/**
 * #3412: the home learns that a detail now covers it only from `blur`. Without that
 * subscription it keeps its first `isFocused()` answer and moves VoiceOver under the
 * detail on a second deletion or when the bar expires there. Synthetic meals only.
 */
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

beforeEach(async () => {
  fixture = await dietScreenFixture('2026-12-07');
  jest.mocked(mealPhotoNative).mockReturnValue(fixture.native);
  focus = jest
    .spyOn(AccessibilityInfo, 'sendAccessibilityEvent')
    .mockImplementation(() => {});
});

afterEach(() => {
  fixture.close();
  focus.mockRestore();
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

async function deleteWithUndo(mealId: string, at: string) {
  await fixture.repository.deleteMeal(mealId, at);
  await act(async () =>
    startMealUndo(fixture.session, fixture.repository, mealId),
  );
}

function focusedTestId() {
  expect(focus).toHaveBeenLastCalledWith(expect.anything(), 'focus');
  return (focus.mock.lastCall?.[0] as { props: { testID?: string } }).props
    .testID;
}

/** Two meals on a home that starts on top, as when a meal is deleted from the home. */
async function homeOnStack() {
  const first = await saveMeal('2026-12-07T03:34:10.000Z', 'a');
  const second = await saveMeal('2026-12-07T08:00:00.000Z', 'b');
  const home = (onTop: boolean) => (
    <DietProviders repository={fixture.repository} session={fixture.session}>
      <FakeStackScreen onTop={onTop}>
        <DietHomeRoute actions={fixture.actions} />
      </FakeStackScreen>
    </DietProviders>
  );
  const view = await render(home(true));
  await screen.findByTestId(`diet-meal-card-${first}`);
  await screen.findByTestId(`diet-meal-card-${second}`);
  focus.mockClear();
  await deleteWithUndo(first, '2026-12-07T06:00:00.000Z');
  await screen.findByTestId('diet-undo-bar');
  await waitFor(() => expect(focus).toHaveBeenCalledTimes(1));
  expect(focusedTestId()).toBe('diet-undo');
  return {
    second,
    // The user opens the other meal's detail: the home is covered.
    cover: () => view.rerender(home(false)),
    uncover: () => view.rerender(home(true)),
  };
}

test('a second deletion while a detail covers the home waits for the home to be on top', async () => {
  const stack = await homeOnStack();
  await stack.cover();
  await deleteWithUndo(stack.second, '2026-12-07T06:01:00.000Z');
  expect(fixture.session.getState().pendingUndoMealId).toBe(stack.second);
  await act(async () => undefined);
  expect(focus).toHaveBeenCalledTimes(1);
  await stack.uncover();
  await waitFor(() => expect(focus).toHaveBeenCalledTimes(2));
  expect(focusedTestId()).toBe('diet-undo');
});

test('an Undo period that ends under another detail moves to the title only on return', async () => {
  jest.useFakeTimers({
    doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask'],
  });
  const stack = await homeOnStack();
  await stack.cover();
  await act(async () => {
    jest.advanceTimersByTime(DIET_UNDO_MS);
  });
  expect(fixture.session.getState().pendingUndoMealId).toBeNull();
  await act(async () => undefined);
  expect(focus).toHaveBeenCalledTimes(1);
  await stack.uncover();
  await waitFor(() => expect(focus).toHaveBeenCalledTimes(2));
  expect(focusedTestId()).toBe('diet-title');
});

test('an expired focus target does not come back after leaving its day and returning', async () => {
  jest.useFakeTimers({
    doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask'],
  });
  await homeOnStack();
  await act(async () => {
    jest.advanceTimersByTime(DIET_UNDO_MS);
  });
  await waitFor(() => expect(focusedTestId()).toBe('diet-title'));
  expect(focus).toHaveBeenCalledTimes(2);
  await act(async () => fixture.session.update({ date: '2026-12-06' }));
  await act(async () => fixture.session.update({ date: '2026-12-07' }));
  await act(async () => undefined);
  expect(focus).toHaveBeenCalledTimes(2);
});

// The home's `focus` event comes when the pop starts; the Undo button waits for the
// deleted detail's native removal commit, which follows the transition's end.
test('the Undo button stays silent on the home until its own detail removal commits', async () => {
  const mealId = await saveMeal('2026-12-07T03:34:10.000Z', 'a');
  const removal = createNativeRemovalView();
  let arm!: ReturnType<typeof useDietUndoRemovalFocus>;
  function ArmRemoval() {
    arm = useDietUndoRemovalFocus();
    return null;
  }
  const home = (onTop: boolean) => (
    <DietProviders repository={fixture.repository} session={fixture.session}>
      <NativeRemovalViewContext.Provider value={removal}>
        <FakeStackScreen onTop={onTop}>
          <ArmRemoval />
          <DietHomeRoute actions={fixture.actions} />
        </FakeStackScreen>
      </NativeRemovalViewContext.Provider>
    </DietProviders>
  );
  const view = await render(home(false));
  await screen.findByTestId(`diet-meal-card-${mealId}`, {
    includeHiddenElements: true,
  });
  focus.mockClear();
  // Deleted on its detail: the offer starts while the detail still covers the home.
  await act(async () => {
    arm(fixture.session, 'deleted-detail', mealId);
  });
  await deleteWithUndo(mealId, '2026-12-07T06:00:00.000Z');
  await screen.findByTestId('diet-undo-bar', { includeHiddenElements: true });
  await view.rerender(home(true));
  await act(async () => undefined);
  expect(focus).not.toHaveBeenCalled();
  await act(async () => removal.complete('another-detail'));
  expect(focus).not.toHaveBeenCalled();
  await act(async () => removal.complete('deleted-detail'));
  await waitFor(() => expect(focus).toHaveBeenCalledTimes(1));
  expect(focusedTestId()).toBe('diet-undo');
});

test('two Undo periods ending on the home each move VoiceOver to the title', async () => {
  jest.useFakeTimers({
    doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask'],
  });
  const stack = await homeOnStack();
  await act(async () => {
    jest.advanceTimersByTime(DIET_UNDO_MS);
  });
  await waitFor(() => expect(focusedTestId()).toBe('diet-title'));
  await deleteWithUndo(stack.second, '2026-12-07T06:01:00.000Z');
  await waitFor(() => expect(focusedTestId()).toBe('diet-undo'));
  await act(async () => {
    jest.advanceTimersByTime(DIET_UNDO_MS);
  });
  await waitFor(() => expect(focusedTestId()).toBe('diet-title'));
  const moves = focus.mock.calls.map(
    ([host]) => (host as { props: { testID?: string } }).props.testID,
  );
  expect(moves).toEqual(['diet-undo', 'diet-title', 'diet-undo', 'diet-title']);
});

// Screen moves pass with a constant key too; this pins one key per move.
test('each expiry is a new title focus request, not a repeat of the last one', async () => {
  jest.useFakeTimers({
    doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask'],
  });
  const { repository, session } = fixture;
  const first = await saveMeal('2026-12-07T03:34:10.000Z', 'a');
  const second = await saveMeal('2026-12-07T08:00:00.000Z', 'b');
  const keys: (string | null)[] = [];
  function Home() {
    const state = useSyncExternalStore(session.subscribe, session.getState);
    const { titleFocusKey } = useDietUndoFocus({
      session,
      repository,
      pendingUndo: state.pendingUndoMealId,
      date: state.date,
      settledRevision: state.revision,
      meals: [],
      onFailed: () => {},
    });
    if (keys.at(-1) !== titleFocusKey) keys.push(titleFocusKey);
    return null;
  }
  await render(<Home />);
  for (const [mealId, at] of [
    [first, '2026-12-07T06:00:00.000Z'],
    [second, '2026-12-07T06:01:00.000Z'],
  ] as const) {
    await deleteWithUndo(mealId, at);
    await act(async () => {
      jest.advanceTimersByTime(DIET_UNDO_MS);
    });
  }
  const requests = keys.filter(key => key !== null);
  expect(requests).toHaveLength(2);
  expect(new Set(requests).size).toBe(2);
});
