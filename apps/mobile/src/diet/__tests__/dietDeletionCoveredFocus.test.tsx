import '../../../test-support/mocks/navigationLeaveRegistration';
import '../testSupport/mockMealPhotoNative';
import '../testSupport/mockMealSessionDate';
import { act, render, screen, waitFor } from '@testing-library/react-native';
import { AccessibilityInfo } from 'react-native';
import { DietHomeScreen } from '../testSupport/dietHomeScreen';
import { mealIdsFor } from '../dietRegistration';
import { mealPhotoNative } from '../mealPhotoNative';
import {
  DietProviders,
  dietScreenFixture,
} from '../testSupport/dietScreenSupport';
import { preparedPhoto } from '../testSupport/dietTestSupport';
import { FakeStackScreen } from '../testSupport/fakeStackScreen';

/**
 * #3412: the home learns that a detail now covers it only from `blur`. Without that
 * subscription it keeps its first `isFocused()` answer and moves VoiceOver under the
 * detail when a deletion completes there. Synthetic meals only.
 */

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

async function deleteAndAnnounce(mealId: string, at: string) {
  await fixture.repository.deleteMeal(mealId, at);
  await act(async () =>
    fixture.session.changed({
      deletionNotice: {
        date: fixture.session.getState().date,
        selectionEnded: false,
      },
    }),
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
        <DietHomeScreen actions={fixture.actions} />
      </FakeStackScreen>
    </DietProviders>
  );
  const view = await render(home(true));
  await screen.findByTestId(`diet-meal-card-${first}`);
  await screen.findByTestId(`diet-meal-card-${second}`);
  focus.mockClear();
  await deleteAndAnnounce(first, '2026-12-07T06:00:00.000Z');
  await waitFor(() =>
    expect(screen.queryByTestId(`diet-meal-card-${first}`)).toBeNull(),
  );
  await waitFor(() => expect(focus).toHaveBeenCalledTimes(1));
  expect(focusedTestId()).toBe('diet-title');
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
  await deleteAndAnnounce(stack.second, '2026-12-07T06:01:00.000Z');
  expect(fixture.session.getState().deletionNotice).not.toBeNull();
  await act(async () => undefined);
  expect(focus).toHaveBeenCalledTimes(1);
  await stack.uncover();
  await waitFor(() => expect(focus).toHaveBeenCalledTimes(2));
  expect(focusedTestId()).toBe('diet-title');
});

test('a pending final deletion does not steal focus after leaving its date and returning', async () => {
  const stack = await homeOnStack();
  await stack.cover();
  await deleteAndAnnounce(stack.second, '2026-12-07T06:01:00.000Z');
  await act(async () => fixture.session.update({ date: '2026-12-06' }));
  await act(async () => fixture.session.update({ date: '2026-12-07' }));
  await stack.uncover();
  await act(async () => undefined);
  expect(focus).toHaveBeenCalledTimes(1);
  expect(await fixture.repository.readMeal(stack.second)).toBeNull();
});

test('two final deletions on the home each move VoiceOver to the title and announce once', async () => {
  const announce = jest
    .spyOn(AccessibilityInfo, 'announceForAccessibilityWithOptions')
    .mockImplementation(() => {});
  announce.mockClear();
  try {
    const stack = await homeOnStack();
    await deleteAndAnnounce(stack.second, '2026-12-07T06:01:00.000Z');
    await waitFor(() => expect(focus).toHaveBeenCalledTimes(2));
    expect(
      focus.mock.calls.map(
        ([host]) => (host as { props: { testID?: string } }).props.testID,
      ),
    ).toEqual(['diet-title', 'diet-title']);
    expect(announce.mock.calls).toEqual([
      ['식사를 지웠어요.', { queue: true }],
      ['식사를 지웠어요.', { queue: true }],
    ]);
  } finally {
    announce.mockRestore();
  }
});
