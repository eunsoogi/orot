import type { DietRepository } from '../dietRepository';
import { registerAddedPhotos } from '../dietRegistration';
import { addMealPhotos, ALBUM_PICK_LIMIT } from '../mealPhotoAdd';
import { fakeNative, storedResult } from '../testSupport/dietTestSupport';

// Regressions found by functional QA of the diet tab; synthetic data only.
const now = () => new Date('2026-12-07T04:00:00.000Z');

function repositoryStub(registeredHashes: readonly string[] = []) {
  const registered = (photo: { contentHash: string }) =>
    registeredHashes.includes(photo.contentHash);
  return {
    discardPhotos: jest.fn(async () => undefined),
    withoutRegistered: jest.fn(async photos => ({
      photos: photos.filter(
        (photo: { contentHash: string }) => !registered(photo),
      ),
      registered: photos.filter(registered).length,
    })),
    saveDrafts: jest.fn(async drafts => ({
      status: 'saved',
      mealIds: drafts.map((draft: { key: string }) => `meal-${draft.key}`),
    })),
  } as unknown as DietRepository;
}

test('an existing meal picks only its free slots; a new registration picks 10', async () => {
  const fake = fakeNative();
  const ports = {
    native: fake.native,
    repository: repositoryStub(),
    askForAnotherShot: jest.fn(),
    now,
  };
  await addMealPhotos('album', ports);
  await addMealPhotos('album', ports, 2);
  expect(jest.mocked(fake.native.pickPhotos).mock.calls).toEqual([
    [ALBUM_PICK_LIMIT],
    [2],
  ]);
});

test('a save left with one photo after removing duplicates still reports them', async () => {
  const fake = fakeNative();
  const duplicate = storedResult('c');
  fake.enqueue([storedResult('a', '2026-12-07T12:10:00'), duplicate]);
  const repository = repositoryStub([duplicate.contentHash]);
  const outcome = await addMealPhotos('album', {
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
  expect(step).toEqual(
    expect.objectContaining({
      kind: 'saved',
      notice: '이미 등록한 사진 1장은 뺐어요.',
    }),
  );
});

test('a failed first shot ends the camera without asking about zero photos', async () => {
  const fake = fakeNative();
  fake.enqueue([{ status: 'failed', reason: 'failed' }]);
  const ask = jest.fn(async () => true);
  const outcome = await addMealPhotos('camera', {
    native: fake.native,
    repository: repositoryStub(),
    askForAnotherShot: ask,
    now,
  });
  expect(fake.native.capturePhoto).toHaveBeenCalledTimes(1);
  expect(ask).not.toHaveBeenCalled();
  expect(outcome).toEqual(
    expect.objectContaining({ photos: [], failures: ['failed'] }),
  );
});

test('failed shots do not use photo slots', async () => {
  const fake = fakeNative();
  fake.enqueue(
    [storedResult('a', null)],
    [{ status: 'failed', reason: 'failed' }],
    [storedResult('b', null)],
  );
  const ask = jest.fn(async () => true);
  const outcome = await addMealPhotos(
    'camera',
    {
      native: fake.native,
      repository: repositoryStub(),
      askForAnotherShot: ask,
      now,
    },
    2,
  );
  // Two slots: the failed middle shot does not count, so the third shot still runs.
  expect(fake.native.capturePhoto).toHaveBeenCalledTimes(3);
  expect(ask.mock.calls).toEqual([[1], [1]]);
  expect(outcome.kind === 'prepared' && outcome.photos).toHaveLength(2);
});
