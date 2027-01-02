import { AlbumImportOperation } from '../albumImportOperation';
import type { DietRepository } from '../dietRepository';
import { registerAddedPhotos } from '../dietRegistration';
import { addMealPhotos } from '../mealPhotoAdd';
import { fakeNative, storedResult } from '../testSupport/dietTestSupport';

const now = () => new Date('2026-12-07T04:00:00.000Z');

function repositoryStub(registeredHashes: string[] = []) {
  return {
    discardPhotos: jest.fn(async () => undefined),
    withoutRegistered: jest.fn(async photos => ({
      photos: photos.filter(
        (photo: { contentHash: string }) =>
          !registeredHashes.includes(photo.contentHash),
      ),
      registered: photos.filter((photo: { contentHash: string }) =>
        registeredHashes.includes(photo.contentHash),
      ).length,
    })),
    saveDrafts: jest.fn(async drafts => ({
      status: 'saved',
      mealIds: drafts.map((draft: { key: string }) => `meal-${draft.key}`),
    })),
  } as unknown as DietRepository & {
    saveDrafts: jest.Mock;
    withoutRegistered: jest.Mock;
  };
}

test('camera shots continue with another shot and keep the shutter time', async () => {
  const fake = fakeNative();
  fake.enqueue([storedResult('a', null)], [storedResult('b', null)]);
  const ask = jest
    .fn()
    .mockResolvedValueOnce(true)
    .mockResolvedValueOnce(false);
  const repository = repositoryStub();
  const outcome = await addMealPhotos('camera', {
    operation: new AlbumImportOperation(() => {}),
    native: fake.native,
    repository,
    askForAnotherShot: ask,
    now,
  });
  expect(ask).toHaveBeenNthCalledWith(1, 1);
  expect(ask).toHaveBeenNthCalledWith(2, 2);
  expect(outcome).toEqual(
    expect.objectContaining({
      kind: 'prepared',
      source: 'camera',
      registered: 0,
    }),
  );
  const photos = outcome.kind === 'prepared' ? outcome.photos : [];
  expect(photos.map(photo => photo.timeSource)).toEqual(['camera', 'camera']);
  // Camera shots are one meal: saving skips the review and opens the detail.
  const step = await registerAddedPhotos(
    outcome,
    repository,
    now().toISOString(),
  );
  expect(step).toEqual({
    kind: 'saved',
    mealId: `meal-${photos[0]!.id}`,
    notice: undefined,
  });
  expect(repository.saveDrafts.mock.calls[0]![0]).toHaveLength(1);
});

test('a denied camera reports camera_denied without opening the camera', async () => {
  const fake = fakeNative({ camera: 'denied' });
  const outcome = await addMealPhotos('camera', {
    operation: new AlbumImportOperation(() => {}),
    native: fake.native,
    repository: repositoryStub(),
    askForAnotherShot: jest.fn(),
    now,
  });
  expect(outcome).toEqual({ kind: 'camera_denied' });
  expect(fake.native.capturePhoto).not.toHaveBeenCalled();
});

test('a cancelled picker creates nothing', async () => {
  const fake = fakeNative();
  const repository = repositoryStub();
  const outcome = await addMealPhotos('album', {
    operation: new AlbumImportOperation(() => {}),
    native: fake.native,
    repository,
    askForAnotherShot: jest.fn(),
    now,
  });
  expect(outcome).toEqual({ kind: 'cancelled' });
  await expect(registerAddedPhotos(outcome, repository, 'x')).resolves.toEqual({
    kind: 'none',
  });
});

test('several album photos drop registered ones and go to the review with failures', async () => {
  const fake = fakeNative();
  const registered = storedResult('c');
  fake.enqueue([
    storedResult('a', '2026-12-07T12:00:00'),
    storedResult('b', '2026-12-07T12:20:00'),
    registered,
    { status: 'failed', reason: 'too_large' },
    storedResult('d', '2026-12-07T19:00:00'),
  ]);
  const repository = repositoryStub([registered.contentHash]);
  const outcome = await addMealPhotos('album', {
    operation: new AlbumImportOperation(() => {}),
    native: fake.native,
    repository,
    askForAnotherShot: jest.fn(),
    now,
  });
  const step = await registerAddedPhotos(
    outcome,
    repository,
    now().toISOString(),
  );
  expect(step.kind).toBe('review');
  if (step.kind !== 'review') return;
  expect(step.review.registered).toBe(1);
  expect(step.review.failures).toEqual(['too_large']);
  expect(step.review.failedPositions).toEqual([4]);
  // 12:00 and 12:20 are one meal; 19:00 is another.
  expect(step.review.drafts.map(draft => draft.photos.length)).toEqual([2, 1]);
});

test('one album photo already saved points to its meal', async () => {
  const fake = fakeNative();
  fake.enqueue([storedResult('e')]);
  const repository = repositoryStub();
  repository.saveDrafts.mockResolvedValueOnce({
    status: 'already_registered',
    mealId: 'meal-owner',
    savedMealIds: [],
  });
  const outcome = await addMealPhotos('album', {
    operation: new AlbumImportOperation(() => {}),
    native: fake.native,
    repository,
    askForAnotherShot: jest.fn(),
    now,
  });
  expect(repository.withoutRegistered).not.toHaveBeenCalled();
  await expect(
    registerAddedPhotos(outcome, repository, now().toISOString()),
  ).resolves.toEqual({
    kind: 'notice',
    message: '이미 등록한 사진이에요',
    existingMealId: 'meal-owner',
  });
});

test('a protected-data error becomes the unlock message', async () => {
  const fake = fakeNative({
    pickPhotos: jest.fn(async () => {
      throw Object.assign(new Error('locked'), {
        code: 'MEAL_PHOTO_PROTECTION_UNAVAILABLE',
      });
    }),
  });
  await expect(
    addMealPhotos('album', {
      operation: new AlbumImportOperation(() => {}),
      native: fake.native,
      repository: repositoryStub(),
      askForAnotherShot: jest.fn(),
      now,
    }),
  ).resolves.toEqual({
    kind: 'error',
    message: '기기 잠금을 해제한 뒤 다시 시도해 주세요.',
  });
});
