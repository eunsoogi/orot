import '../../../test-support/mocks/navigationLeaveRegistration';
import '../testSupport/mockMealPhotoNative';
import '../testSupport/mockMealSessionDate';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { AccessibilityInfo, ScrollView } from 'react-native';
import { NavigationMotionContext } from '../../navigation/NavigationMotionContext';
import {
  createNativeRemovalView,
  NativeRemovalViewContext,
} from '../../navigation/navigationNativeRemovalView';
import { DietHomeRoute } from '../DietHomeRoute';
import { mealIdsFor } from '../dietRegistration';
import { useDietRemovalFocus } from '../dietRemovalFocus';
import { mealPhotoNative } from '../mealPhotoNative';
import { duo, DuoHost, saveDuoMeal } from '../testSupport/dietDuoSupport';
import { dietScreenFixture } from '../testSupport/dietScreenSupport';
import { preparedPhoto } from '../testSupport/dietTestSupport';
import { FakeStackScreen } from '../testSupport/fakeStackScreen';

jest.mock('../../navigation/useNavigationActionPlacement', () => ({
  useNavigationActionPlacement: jest.fn(() => 'contextual'),
}));

let fixture: Awaited<ReturnType<typeof dietScreenFixture>>;

async function deleteAndAnnounce(
  mealId: string,
  notice = { date: fixture.session.getState().date, selectionEnded: false },
) {
  await act(async () => {
    await fixture.repository.deleteMeal(mealId, '2026-12-07T05:00:00.000Z');
    fixture.session.changed({ deletionNotice: notice });
  });
}

beforeEach(async () => {
  fixture = await dietScreenFixture('2026-12-07');
  jest.mocked(mealPhotoNative).mockReturnValue(fixture.native);
});

afterEach(() => {
  fixture.close();
  jest.useRealTimers();
});

test('changing the Diet owner does not move a confirmed deletion onto another screen', async () => {
  const focus = jest
    .spyOn(AccessibilityInfo, 'sendAccessibilityEvent')
    .mockImplementation(() => {});
  const other = await dietScreenFixture('2026-12-07');
  try {
    const mealId = await saveDuoMeal(fixture);
    const narrow = { ...duo, contentWidth: 320 };
    const draw = (owner: typeof fixture) => (
      <NavigationMotionContext.Provider value={true}>
        <DuoHost fixture={owner} layout={narrow}>
          <DietHomeRoute actions={owner.actions} />
        </DuoHost>
      </NavigationMotionContext.Provider>
    );
    const root = await render(draw(fixture));
    await screen.findByTestId(`diet-meal-card-${mealId}`);
    await deleteAndAnnounce(mealId);
    await screen.findByTestId('diet-empty');
    focus.mockClear();
    await root.rerender(draw(other));
    await screen.findByTestId('diet-empty');
    expect(await fixture.repository.readMeal(mealId)).toBeNull();
    expect(other.session.getState().deletionNotice).toBeNull();
    expect(focus).not.toHaveBeenCalled();
    await root.unmount();
  } finally {
    focus.mockRestore();
    other.close();
  }
});

test('cold 320 pt return focuses the title only after native removal commit', async () => {
  const focus = jest
    .spyOn(AccessibilityInfo, 'sendAccessibilityEvent')
    .mockImplementation(() => {});
  const scroll = jest
    .spyOn(ScrollView.prototype, 'scrollTo')
    .mockImplementation(() => {});
  const date = '2026-12-06';
  const child = 'cold-deleted-meal-detail';
  const removal = createNativeRemovalView();
  let arm!: ReturnType<typeof useDietRemovalFocus>;
  function ObserveRemoval() {
    arm = useDietRemovalFocus();
    return null;
  }
  try {
    const photo = preparedPhoto('a', `${date}T03:34:10.000Z`);
    fixture.store(photo.id);
    const drafts = [{ key: photo.id, photos: [photo] }];
    const ids = mealIdsFor(drafts);
    await fixture.repository.saveDrafts(drafts, ids, `${date}T05:00:00.000Z`);
    const mealId = `meal-${photo.id}`;
    const narrow = { ...duo, contentWidth: 320 };
    const draw = (onTop: boolean) => (
      <NavigationMotionContext.Provider value={true}>
        <NativeRemovalViewContext.Provider value={removal}>
          <FakeStackScreen onTop={onTop}>
            <DuoHost fixture={fixture} layout={narrow}>
              <ObserveRemoval />
              <DietHomeRoute actions={fixture.actions} />
            </DuoHost>
          </FakeStackScreen>
        </NativeRemovalViewContext.Provider>
      </NavigationMotionContext.Provider>
    );
    const root = await render(draw(true));
    await fireEvent(
      screen.getByTestId('diet-week-strip'),
      'contentSizeChange',
      370,
      44,
    );
    await fireEvent.press(screen.getByTestId('diet-date-previous'));
    expect(scroll).not.toHaveBeenCalled();
    await fireEvent(screen.getByTestId('diet-week-strip'), 'layout', {
      nativeEvent: { layout: { width: 320 } },
    });
    expect(scroll).toHaveBeenLastCalledWith({ x: 50, animated: false });
    await screen.findByTestId(`diet-meal-card-${mealId}`);
    await root.rerender(draw(false));
    const notice = { date, selectionEnded: false };
    await act(async () => {
      arm(fixture.session, child, notice);
    });
    await deleteAndAnnounce(mealId, notice);
    await screen.findByTestId('diet-empty');
    focus.mockClear();
    expect(await fixture.repository.readMeal(mealId)).toBeNull();
    await root.rerender(draw(true));
    expect(focus).not.toHaveBeenCalled();
    await act(async () => removal.complete('foreign-detail'));
    expect(focus).not.toHaveBeenCalled();
    await act(async () => removal.complete(child));
    await waitFor(() => expect(focus).toHaveBeenCalledTimes(1));
    expect(focus.mock.lastCall?.[0]).toMatchObject({
      props: expect.objectContaining({ testID: 'diet-title' }),
    });
    await root.unmount();
  } finally {
    focus.mockRestore();
    scroll.mockRestore();
  }
});
