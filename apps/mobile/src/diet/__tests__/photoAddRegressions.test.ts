import { AlbumImportOperation } from '../albumImportOperation';
import type { DietRepository } from '../dietRepository';
import { failureNotice, registerAddedPhotos } from '../dietRegistration';
import { addMealPhotos } from '../mealPhotoAdd';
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

test.each([6, 30, 100])(
  'an album selection of %i photos keeps every photo in the chosen order',
  async count => {
    const fake = fakeNative();
    const picked = Array.from({ length: count }, (_, index) => ({
      ...storedResult('a'),
      contentHash: `sha256:${String(index).padStart(64, '0')}`,
    }));
    fake.enqueue(picked);
    const outcome = await addMealPhotos('album', {
      operation: new AlbumImportOperation(() => {}),
      native: fake.native,
      repository: repositoryStub(),
      askForAnotherShot: jest.fn(),
      now,
    });
    // The picker gets no limit.
    expect(fake.native.pickPhotos).toHaveBeenCalledWith(expect.any(String));
    expect(
      outcome.kind === 'prepared' && outcome.photos.map(photo => photo.id),
    ).toEqual(picked.map(photo => photo.id));
  },
);

test('a save left with one photo after removing duplicates still reports them', async () => {
  const fake = fakeNative();
  const duplicate = storedResult('c');
  fake.enqueue([storedResult('a', '2026-12-07T12:10:00'), duplicate]);
  const repository = repositoryStub([duplicate.contentHash]);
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
    operation: new AlbumImportOperation(() => {}),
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

test.each([6, 30])(
  'the camera continues past a failed shot until the person stops at %i photos',
  async count => {
    const fake = fakeNative();
    fake.enqueue(
      [storedResult('a', null)],
      [{ status: 'failed', reason: 'failed' }],
      ...Array.from({ length: count - 1 }, (_, index) => [
        {
          ...storedResult('b', null),
          contentHash: `sha256:${String(index).padStart(64, '0')}`,
        },
      ]),
    );
    const ask = jest.fn(async (taken: number) => taken < count);
    const outcome = await addMealPhotos('camera', {
      operation: new AlbumImportOperation(() => {}),
      native: fake.native,
      repository: repositoryStub(),
      askForAnotherShot: ask,
      now,
    });
    expect(fake.native.capturePhoto).toHaveBeenCalledTimes(count + 1);
    // The failed shot asks again with the same count.
    expect(ask.mock.calls.slice(0, 3)).toEqual([[1], [1], [2]]);
    expect(outcome).toMatchObject({ failures: ['failed'] });
    expect(outcome.kind === 'prepared' && outcome.photos).toHaveLength(count);
  },
);

test('photos left out of a large selection are named by their place and reason', async () => {
  const fake = fakeNative();
  const failure = (reason: 'unsupported' | 'storage_full') => ({
    status: 'failed' as const,
    reason,
  });
  fake.enqueue(
    [
      storedResult('a'),
      failure('storage_full'),
      storedResult('b'),
      ...Array.from({ length: 4 }, () => failure('storage_full')),
    ],
    [storedResult('c'), failure('unsupported'), failure('storage_full')],
  );
  const notice = async () => {
    const outcome = await addMealPhotos('album', {
      operation: new AlbumImportOperation(() => {}),
      native: fake.native,
      repository: repositoryStub(),
      askForAnotherShot: jest.fn(),
      now,
    });
    if (outcome.kind !== 'prepared') throw new Error('not prepared');
    return failureNotice(outcome.failures, outcome.failedPositions);
  };
  expect(await notice()).toBe(
    '고른 순서로 2, 4~7번째 사진은 등록하지 못했어요.\n기기 저장 공간이 부족해요.',
  );
  // Different reasons cannot share one line, so only the places are named.
  expect(await notice()).toBe('고른 순서로 2~3번째 사진은 등록하지 못했어요.');
});
