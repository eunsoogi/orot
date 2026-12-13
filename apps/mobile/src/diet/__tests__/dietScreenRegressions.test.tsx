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
import { ALBUM_PICK_LIMIT } from '../mealPhotoAdd';
import { MealDetailRoute } from '../MealDetailRoute';
import { mealPhotoNative } from '../mealPhotoNative';
import {
  DietProviders,
  dietScreenFixture,
} from '../testSupport/dietScreenSupport';
import { preparedPhoto, storedResult } from '../testSupport/dietTestSupport';

// Regressions found by functional QA of the diet tab; synthetic data only.
jest.mock('../../navigation', () => ({
  useNavigationLeaveStateRegistration: jest.fn(),
}));
jest.mock('../dietPrompts', () => ({
  chooseAddPhotoSource: jest.fn(async () => 'album'),
  askForAnotherShot: jest.fn(async () => false),
  explainCameraDenied: jest.fn(async () => false),
  confirmMealDeletion: jest.fn(async () => true),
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

beforeEach(async () => {
  fixture = await dietScreenFixture('2026-12-07');
  jest.mocked(mealPhotoNative).mockReturnValue(fixture.native);
});

afterEach(() => {
  fixture.close();
  jest.useRealTimers();
});

function screenFor(route: 'home' | 'detail') {
  return render(
    <DietProviders repository={fixture.repository} session={fixture.session}>
      {route === 'home' ? (
        <DietHomeRoute actions={fixture.actions} />
      ) : (
        <MealDetailRoute actions={fixture.actions} />
      )}
    </DietProviders>,
  );
}

async function saveMeal(...digits: string[]) {
  const photos = digits.map((digit, index) =>
    preparedPhoto(digit, `2026-12-07T03:0${index}:00.000Z`),
  );
  photos.forEach(photo => fixture.store(photo.id));
  const drafts = [{ key: photos[0]!.id, photos }];
  await fixture.repository.saveDrafts(
    drafts,
    mealIdsFor(drafts),
    '2026-12-07T04:00:00.000Z',
  );
  return `meal-${photos[0]!.id}`;
}

test('the home album picks up to 10 photos', async () => {
  await screenFor('home');
  await screen.findByTestId('diet-empty');
  await fireEvent.press(screen.getByTestId('diet-add'));
  await waitFor(() =>
    expect(fixture.native.pickPhotos).toHaveBeenCalledWith(ALBUM_PICK_LIMIT),
  );
});

test('leaving the home screen still commits the deletion when the period ends', async () => {
  const mealId = await saveMeal('2');
  const home = await screenFor('home');
  await screen.findByText('점심');
  const commit = jest.spyOn(fixture.repository, 'commitDelete');
  jest.useFakeTimers({
    doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask'],
  });
  await fixture.repository.deleteMeal(mealId, '2026-12-07T05:00:00.000Z');
  await act(async () =>
    startMealUndo(fixture.session, fixture.repository, mealId),
  );
  jest.advanceTimersByTime(4_000);
  // Opening another screen or tab unmounts the home.
  await home.unmount();
  await act(async () => {
    jest.advanceTimersByTime(DIET_UNDO_MS - 4_000);
  });
  await waitFor(() => expect(commit).toHaveBeenCalledWith(mealId));
  expect(fixture.session.getState().pendingUndoMealId).toBeNull();
  // The committed photo no longer blocks registering the same photo again.
  const again = await fixture.repository.withoutRegistered([
    preparedPhoto('2'),
  ]);
  expect(again.registered).toBe(0);
});

test('a notice from saving one photo reaches the meal detail', async () => {
  fixture.enqueue([
    storedResult('3', '2026-12-07T12:15:00'),
    { status: 'failed', reason: 'too_large' },
  ]);
  const home = await screenFor('home');
  await screen.findByTestId('diet-empty');
  await fireEvent.press(screen.getByTestId('diet-add'));
  await waitFor(() =>
    expect(fixture.actions.push).toHaveBeenCalledWith('diet-meal'),
  );
  await home.unmount();
  await screenFor('detail');
  expect(
    await screen.findByText('20MB가 넘는 사진은 등록할 수 없어요.'),
  ).toBeVisible();
  expect(fixture.session.getState().mealNotice).toBeNull();
});

test('a failed photo save keeps its error over the left-out notice', async () => {
  const mealId = await saveMeal('4', '5', '6', '7');
  fixture.session.update({ openMealId: mealId });
  await screenFor('detail');
  await screen.findByTestId('diet-meal-photos');
  // Another write fills the fifth slot while the picker is open.
  jest.spyOn(fixture.native, 'pickPhotos').mockImplementationOnce(async () => {
    const concurrent = preparedPhoto('8', '2026-12-07T03:04:00.000Z');
    fixture.store(concurrent.id);
    await fixture.repository.addPhotos(mealId, [concurrent]);
    const picked = storedResult('f', '2026-12-07T12:20:00');
    fixture.store(picked.id);
    return [picked, { status: 'failed', reason: 'too_large' }];
  });
  if (!screen.queryByTestId('diet-meal-add-photo')) {
    await fireEvent.press(screen.getByTestId('diet-meal-photo-manage'));
  }
  await fireEvent.press(screen.getByTestId('diet-meal-add-photo'));
  expect(
    await screen.findByText('한 식사에 사진 5장까지 넣을 수 있어요.'),
  ).toBeVisible();
  expect(screen.queryByText('20MB가 넘는 사진은 등록할 수 없어요.')).toBeNull();
  expect((await fixture.repository.readMeal(mealId))!.photos).toHaveLength(5);
});
