import '../../../test-support/mocks/navigationLeaveRegistration';
import '../testSupport/mockMealPhotoNative';
import '../testSupport/mockAlbumSelection';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { AccessibilityInfo, AppState, DeviceEventEmitter } from 'react-native';
import { MealDetailRoute } from '../MealDetailRoute';
import {
  mealPhotoNative,
  type MealPhotoImportResult,
} from '../mealPhotoNative';
import { saveExportMeal } from '../testSupport/dietExportSupport';
import { DietHomeScreen } from '../testSupport/dietHomeScreen';
import {
  DietProviders,
  dietScreenFixture,
} from '../testSupport/dietScreenSupport';

/** The count shown while an album selection is stored photo by photo. Synthetic photos only. */
let fixture: Awaited<ReturnType<typeof dietScreenFixture>>;
let finish: (results: MealPhotoImportResult[]) => void;

beforeEach(async () => {
  fixture = await dietScreenFixture('2026-12-07');
  jest.mocked(mealPhotoNative).mockReturnValue(fixture.native);
  jest.mocked(fixture.native.pickPhotos).mockImplementation(
    () =>
      new Promise(resolve => {
        finish = resolve;
      }),
  );
});

afterEach(() => {
  jest.useRealTimers();
  fixture.close();
  jest.restoreAllMocks();
});

const progress = (done: number, total = 30) =>
  act(async () => {
    if (done === 0)
      DeviceEventEmitter.emit('MealPhotoImportReady', {
        operationId: jest.mocked(fixture.native.pickPhotos).mock.calls[0]?.[0],
      });
    DeviceEventEmitter.emit('MealPhotoImportProgress', {
      operationId: jest.mocked(fixture.native.pickPhotos).mock.calls[0]?.[0],
      done,
      total,
    });
  });
const text = (done: number, total = 30) =>
  `선택한 사진을 준비하고 있어요. (${total}장 중 ${done}장)`;

async function startAdd(route: 'home' | 'detail') {
  if (route === 'detail') {
    const meal = await saveExportMeal(fixture, '2026-12-07T03:00:00.000Z', 1);
    fixture.session.update({ openMealId: meal.mealId });
  }
  const Route = route === 'home' ? DietHomeScreen : MealDetailRoute;
  await render(
    <DietProviders repository={fixture.repository} session={fixture.session}>
      <Route actions={fixture.actions} />
    </DietProviders>,
  );
  const add = route === 'home' ? 'diet-add' : 'diet-meal-add-photo';
  await fireEvent.press(await screen.findByTestId(add));
  await waitFor(() => expect(fixture.native.pickPhotos).toHaveBeenCalled());
}

test.each(['home', 'detail'] as const)(
  'the %s shows the real count until the add ends, also while the app is away',
  async route => {
    await startAdd(route);
    // The picker is still open, so nothing is being prepared yet.
    expect(screen.queryByTestId('diet-import-progress')).toBeNull();
    await progress(0);
    expect(screen.getByText(text(0))).toBeVisible();
    await progress(7);
    expect(screen.getByText(text(7))).toBeVisible();
    const listeners = jest
      .mocked(AppState.addEventListener)
      .mock.calls.filter(([type]) => type === 'change');
    expect(listeners).not.toHaveLength(0);
    for (const state of ['inactive', 'background', 'active'] as const) {
      await act(async () =>
        listeners.forEach(([, listener]) => listener(state)),
      );
      expect(screen.getByText(text(7))).toBeVisible();
    }
    await act(async () => finish([]));
    await waitFor(() =>
      expect(screen.queryByTestId('diet-import-progress')).toBeNull(),
    );
  },
);

test('VoiceOver hears the progress now and then, not every photo', async () => {
  await startAdd('home');
  const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility');
  jest.useFakeTimers({
    doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask'],
  });
  for (let done = 0; done <= 20; done += 1) await progress(done);
  expect(announce).not.toHaveBeenCalled();
  await act(async () => jest.advanceTimersByTime(5000));
  await act(async () => jest.advanceTimersByTime(5000));
  expect(announce.mock.calls).toEqual([[text(20)]]);
  jest.useRealTimers();
  await act(async () => finish([]));
});
