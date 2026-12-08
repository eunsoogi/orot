import { mealIdsFor, registerAddedPhotos } from '../dietRegistration';
import type { AddPhotoOutcome } from '../mealPhotoAdd';
import { dietScreenFixture } from '../testSupport/dietScreenSupport';
import { preparedPhoto } from '../testSupport/dietTestSupport';

// A camera shot exists nowhere but in the app, so a failed save must not lose it.
const now = '2026-12-07T05:00:00.000Z';

let fixture: Awaited<ReturnType<typeof dietScreenFixture>>;

beforeEach(async () => {
  fixture = await dietScreenFixture('2026-12-07');
});

afterEach(() => fixture.close());

function cameraShot(digit: string) {
  const photo = preparedPhoto(digit);
  fixture.store(photo.id);
  const outcome: AddPhotoOutcome = {
    kind: 'prepared',
    source: 'camera',
    photos: [photo],
    failures: [],
    registered: 0,
  };
  return { photo, outcome };
}

function failNextSave(error: Error) {
  return jest
    .spyOn(fixture.repository, 'saveDrafts')
    .mockRejectedValueOnce(Object.assign(error, { savedMealIds: [] }));
}

test('a failed save keeps the photo and a retry stores it as one meal', async () => {
  const { photo, outcome } = cameraShot('1');
  const save = failNextSave(
    Object.assign(new Error('full'), { code: 'MEAL_PHOTO_STORAGE_FULL' }),
  );
  const ask = jest.fn(async () => {
    // The file is still on disk while the person decides.
    expect(fixture.files.has(photo.id)).toBe(true);
    return true;
  });
  const step = await registerAddedPhotos(outcome, fixture.repository, now, ask);
  expect(ask).toHaveBeenCalledTimes(1);
  expect(ask).toHaveBeenCalledWith('기기 저장 공간이 부족해요.');
  expect(save).toHaveBeenCalledTimes(2);
  expect(step).toEqual({
    kind: 'saved',
    mealId: `meal-${photo.id}`,
    notice: undefined,
  });
  const stored = await fixture.repository.readMeal(`meal-${photo.id}`);
  expect(stored?.photos.map(item => item.id)).toEqual([photo.id]);
  expect(fixture.files.has(photo.id)).toBe(true);
  // The stored photo survives the next launch's reconciliation.
  await fixture.repository.recover(now);
  expect(fixture.files.has(photo.id)).toBe(true);
});

test('cancelling after a failed save removes the photo and leaves no orphan', async () => {
  const { photo, outcome } = cameraShot('2');
  failNextSave(new Error('database'));
  const ask = jest.fn(async () => false);
  const step = await registerAddedPhotos(outcome, fixture.repository, now, ask);
  expect(ask).toHaveBeenCalledWith('저장하지 못했어요.');
  expect(step).toEqual({ kind: 'notice', message: '저장하지 못했어요.' });
  expect(fixture.files.has(photo.id)).toBe(false);
  await expect(
    fixture.repository.readMeal(`meal-${photo.id}`),
  ).resolves.toBeNull();
  await fixture.repository.recover(now);
  expect(fixture.files.size).toBe(0);
});

test('a photo kept for a retry is removed at the next launch if the app stops', async () => {
  const { photo, outcome } = cameraShot('3');
  failNextSave(new Error('database'));
  // The app stops while the retry question is open: the question never gets an answer.
  await new Promise<void>(asked => {
    registerAddedPhotos(outcome, fixture.repository, now, () => {
      asked();
      return new Promise<boolean>(() => undefined);
    });
  });
  expect(fixture.files.has(photo.id)).toBe(true);
  await fixture.repository.recover(now);
  expect(fixture.files.has(photo.id)).toBe(false);
});

test('a photo that is already registered still points to its meal without a retry', async () => {
  const first = preparedPhoto('4');
  fixture.store(first.id);
  const drafts = [{ key: first.id, photos: [first] }];
  await fixture.repository.saveDrafts(drafts, mealIdsFor(drafts), now);
  const { outcome } = cameraShot('4');
  const ask = jest.fn(async () => true);
  await expect(
    registerAddedPhotos(outcome, fixture.repository, now, ask),
  ).resolves.toEqual({
    kind: 'notice',
    message: '이미 등록한 사진이에요',
    existingMealId: `meal-${first.id}`,
  });
  expect(ask).not.toHaveBeenCalled();
  expect(fixture.files.has(first.id)).toBe(true);
});
