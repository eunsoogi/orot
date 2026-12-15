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
import { startMealUndo } from '../dietUndo';
import { useDietUndoRemovalFocus } from '../dietUndoRemovalFocus';
import { mealPhotoNative } from '../mealPhotoNative';
import {
  duo,
  DuoHost,
  pressRail,
  saveDuoMeal,
} from '../testSupport/dietDuoSupport';
import { dietScreenFixture } from '../testSupport/dietScreenSupport';
import { preparedPhoto } from '../testSupport/dietTestSupport';
import { FakeStackScreen } from '../testSupport/fakeStackScreen';

jest.mock('../../navigation', () => ({
  useNavigationLeaveStateRegistration: jest.fn(),
}));
jest.mock('../../navigation/useNavigationActionPlacement', () => ({
  useNavigationActionPlacement: jest.fn(() => 'contextual'),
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

async function deleteAndOfferUndo(mealId: string) {
  await act(async () => {
    await fixture.repository.deleteMeal(mealId, '2026-12-07T05:00:00.000Z');
    startMealUndo(fixture.session, fixture.repository, mealId);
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

test('changing the Diet owner does not expire an Undo offer onto another screen', async () => {
  jest.useFakeTimers({ doNotFake: ['setImmediate', 'queueMicrotask'] });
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
    await deleteAndOfferUndo(mealId);
    await screen.findByTestId('diet-undo-bar');
    focus.mockClear();
    await root.rerender(draw(other));
    await screen.findByTestId('diet-empty');
    expect(fixture.session.getState().pendingUndoMealId).toBe(mealId);
    expect(other.session.getState().pendingUndoMealId).toBeNull();
    expect(focus).not.toHaveBeenCalled();
    await root.unmount();
  } finally {
    focus.mockRestore();
    other.close();
  }
});

test('cold 320 pt return restores the exact visible card only after native removal commit', async () => {
  const focus = jest
    .spyOn(AccessibilityInfo, 'sendAccessibilityEvent')
    .mockImplementation(() => {});
  const scroll = jest
    .spyOn(ScrollView.prototype, 'scrollTo')
    .mockImplementation(() => {});
  const date = '2026-12-06';
  const child = 'cold-deleted-meal-detail';
  const removal = createNativeRemovalView();
  let arm!: ReturnType<typeof useDietUndoRemovalFocus>;
  function ObserveRemoval() {
    arm = useDietUndoRemovalFocus();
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
    await act(async () => {
      arm(fixture.session, child, mealId);
    });
    await deleteAndOfferUndo(mealId);
    await screen.findByTestId('diet-undo-bar');
    focus.mockClear();
    await pressRail('diet-undo-delete');
    await screen.findByTestId(`diet-meal-card-${mealId}`);
    expect(await fixture.repository.readMeal(mealId)).not.toBeNull();
    await root.rerender(draw(true));
    expect(focus).not.toHaveBeenCalled();
    await act(async () => removal.complete('foreign-detail'));
    expect(focus).not.toHaveBeenCalled();
    await act(async () => removal.complete(child));
    await waitFor(() => expect(focus).toHaveBeenCalledTimes(1));
    expect(focus.mock.lastCall?.[0]).toMatchObject({
      props: expect.objectContaining({ testID: `diet-meal-card-${mealId}` }),
    });
    await root.unmount();
  } finally {
    focus.mockRestore();
    scroll.mockRestore();
  }
});
