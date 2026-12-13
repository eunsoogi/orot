import { fireEvent, render, screen } from '@testing-library/react-native';
import { mealIdsFor } from '../dietRegistration';
import { MealDetailRoute } from '../MealDetailRoute';
import { mealPhotoNative } from '../mealPhotoNative';
import { withMealPhotoStamps } from '../stampedDietRepository';
import {
  DietProviders,
  dietScreenFixture,
} from '../testSupport/dietScreenSupport';
import { preparedPhoto, storedResult } from '../testSupport/dietTestSupport';

/**
 * #3280: a lost photo (#3247) re-added from another meal's detail goes back to its own meal
 * (#3253), and the detail says so with the home's notice and link. Rows are written through
 * the real save path and migrations; only the file store loses the files, as on the affected
 * devices. Synthetic ids and hashes only.
 */
jest.mock('../../navigation', () => ({
  useNavigationLeaveStateRegistration: jest.fn(),
}));
jest.mock('../dietPrompts', () => ({
  chooseAddPhotoSource: jest.fn(async () => 'album'),
  askForAnotherShot: jest.fn(async () => false),
  explainCameraDenied: jest.fn(async () => false),
  confirmMealDeletion: jest.fn(async () => true),
  askToRetrySave: jest.fn(async () => false),
}));
jest.mock('../mealPhotoNative', () => ({
  ...jest.requireActual('../mealPhotoNative'),
  mealPhotoNative: jest.fn(),
}));

let fixture: Awaited<ReturnType<typeof dietScreenFixture>>;

beforeEach(async () => {
  jest.clearAllMocks();
  fixture = await dietScreenFixture('2026-12-07');
  jest.mocked(mealPhotoNative).mockReturnValue(fixture.native);
});

afterEach(() => fixture.close());

async function saveMeal(digit: string, capturedAt: string) {
  const photo = preparedPhoto(digit, capturedAt);
  fixture.store(photo.id);
  const drafts = [{ key: photo.id, photos: [photo] }];
  const saved = await fixture.repository.saveDrafts(
    drafts,
    mealIdsFor(drafts),
    '2026-12-07T06:00:00.000Z',
  );
  if (saved.status !== 'saved') throw new Error('setup save failed');
  return { mealId: saved.mealIds[0]!, photo };
}

const photoIds = async (mealId: string) =>
  (await fixture.repository.readMeal(mealId))?.photos.map(p => p.id);

/** Meal A lost its photo file; the person opens meal B and adds the same image again. */
async function readdFrom(open: 'A' | 'B') {
  const a = await saveMeal('a', '2026-12-07T00:10:00.000Z');
  const b = await saveMeal('b', '2026-12-07T03:10:00.000Z');
  fixture.files.delete(a.photo.id);
  const again = storedResult('a', '2026-12-07T09:10:00');
  fixture.enqueue([again]);
  fixture.session.update({ openMealId: open === 'A' ? a.mealId : b.mealId });
  const repository = withMealPhotoStamps(fixture.repository, fixture.native);
  await render(
    <DietProviders repository={repository} session={fixture.session}>
      <MealDetailRoute actions={fixture.actions} />
    </DietProviders>,
  );
  await screen.findByTestId('diet-meal-photos');
  if (!screen.queryByTestId('diet-meal-add-photo')) {
    await fireEvent.press(screen.getByTestId('diet-meal-photo-manage'));
  }
  await fireEvent.press(screen.getByTestId('diet-meal-add-photo'));
  return { a, b, again };
}

test('re-adding from another meal restores it there and links to that meal', async () => {
  const { a, b, again } = await readdFrom('B');
  expect(await screen.findByText('이미 등록한 사진이에요')).toBeVisible();
  // The photo row moved to the new files only; meal B is unchanged.
  expect(await photoIds(a.mealId)).toEqual([again.id]);
  expect(await photoIds(b.mealId)).toEqual([b.photo.id]);
  expect(fixture.files.has(again.id)).toBe(true);
  expect(
    screen.queryByTestId(`diet-meal-photo-${again.id}-display`),
  ).toBeNull();

  // The link opens meal A above meal B (#3318); the stack test covers Back.
  await fireEvent.press(screen.getByTestId('diet-notice-open-existing'));
  expect(fixture.session.getState().openMealId).toBe(a.mealId);
  expect(fixture.actions.push).toHaveBeenCalledWith('diet-meal');
  expect(screen.queryByTestId('diet-notice')).toBeNull();
});

test('re-adding from the same meal keeps showing the photo without a notice', async () => {
  const { a, again } = await readdFrom('A');
  expect(
    await screen.findByTestId(`diet-meal-photo-${again.id}-display`),
  ).toBeTruthy();
  expect(await photoIds(a.mealId)).toEqual([again.id]);
  expect(screen.queryByTestId('diet-notice')).toBeNull();
});
