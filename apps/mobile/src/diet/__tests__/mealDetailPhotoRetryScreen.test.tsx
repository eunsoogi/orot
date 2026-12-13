import {
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import type { NavigationLeaveState } from '../../navigation/navigationLeaveGuard';
import { askToRetrySave } from '../dietPrompts';
import { mealIdsFor } from '../dietRegistration';
import { MealDetailRoute } from '../MealDetailRoute';
import { mealPhotoNative } from '../mealPhotoNative';
import {
  DietProviders,
  dietScreenFixture,
} from '../testSupport/dietScreenSupport';
import { preparedPhoto, storedResult } from '../testSupport/dietTestSupport';

// #3288: a camera shot added in the meal detail survives a failed save until the person cancels.
let mockLeaveState: NavigationLeaveState | null = null;
jest.mock('../../navigation', () => ({
  useNavigationLeaveStateRegistration: (state: NavigationLeaveState) => {
    mockLeaveState = state;
  },
}));
jest.mock('../dietPrompts', () => ({
  chooseAddPhotoSource: jest.fn(async () => 'camera'),
  askForAnotherShot: jest.fn(async () => false),
  explainCameraDenied: jest.fn(async () => false),
  confirmMealDeletion: jest.fn(async () => true),
  askToRetrySave: jest.fn(async () => false),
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
  mockLeaveState = null;
  jest.clearAllMocks();
  fixture = await dietScreenFixture('2026-12-07');
  jest.mocked(mealPhotoNative).mockReturnValue(fixture.native);
});

afterEach(() => fixture.close());

/** Opens the detail of a saved one-photo meal and takes a shot whose first save fails. */
async function takeShotThatFailsToSave(retry: boolean) {
  const original = preparedPhoto('1');
  fixture.store(original.id);
  const drafts = [{ key: original.id, photos: [original] }];
  const saved = await fixture.repository.saveDrafts(
    drafts,
    mealIdsFor(drafts),
    '2026-12-07T06:00:00.000Z',
  );
  if (saved.status !== 'saved') throw new Error('setup save failed');
  const mealId = saved.mealIds[0]!;
  fixture.session.update({ openMealId: mealId });
  const shot = storedResult('2', '2026-12-07T12:20:00');
  fixture.enqueue([shot]);
  jest
    .spyOn(fixture.repository, 'addPhotos')
    .mockRejectedValueOnce(
      Object.assign(new Error('full'), { code: 'MEAL_PHOTO_STORAGE_FULL' }),
    );
  jest.mocked(askToRetrySave).mockImplementationOnce(async () => {
    // While the question is open the photo is on disk and the screen stays locked.
    expect(fixture.files.has(shot.id)).toBe(true);
    expect(mockLeaveState).toEqual(
      expect.objectContaining({ canLeave: false, hasOngoingOperation: true }),
    );
    return retry;
  });
  await render(
    <DietProviders repository={fixture.repository} session={fixture.session}>
      <MealDetailRoute actions={fixture.actions} />
    </DietProviders>,
  );
  await screen.findByTestId('diet-meal-photos');
  if (!screen.queryByTestId('diet-meal-add-photo')) {
    await fireEvent.press(screen.getByTestId('diet-meal-photo-manage'));
  }
  await fireEvent.press(screen.getByTestId('diet-meal-add-photo'));
  expect(askToRetrySave).toHaveBeenCalledTimes(1);
  expect(askToRetrySave).toHaveBeenCalledWith(
    '기기 저장 공간이 부족해요.',
    'camera',
  );
  return { mealId, original, shot };
}

test('"다시 시도" attaches the same shot to the same meal', async () => {
  const { mealId, original, shot } = await takeShotThatFailsToSave(true);
  await waitFor(async () =>
    expect(
      (await fixture.repository.readMeal(mealId))?.photos.map(p => p.id),
    ).toEqual([original.id, shot.id]),
  );
  expect(fixture.native.capturePhoto).toHaveBeenCalledTimes(1);
  expect(screen.queryByText('기기 저장 공간이 부족해요.')).toBeNull();
});

test('"취소" discards the shot and shows the error in the detail notice', async () => {
  const { mealId, original, shot } = await takeShotThatFailsToSave(false);
  expect(await screen.findByText('기기 저장 공간이 부족해요.')).toBeVisible();
  expect(fixture.files.has(shot.id)).toBe(false);
  expect(
    (await fixture.repository.readMeal(mealId))?.photos.map(p => p.id),
  ).toEqual([original.id]);
  expect(mockLeaveState).toEqual(expect.objectContaining({ canLeave: true }));
});
