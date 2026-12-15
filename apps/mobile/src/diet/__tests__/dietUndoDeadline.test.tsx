import { act } from '@testing-library/react-native';
import { mealIdsFor } from '../dietRegistration';
import { DIET_UNDO_MS, startMealUndo, undoMealDelete } from '../dietUndo';
import { mealPhotoNative } from '../mealPhotoNative';
import { dietScreenFixture } from '../testSupport/dietScreenSupport';
import { preparedPhoto } from '../testSupport/dietTestSupport';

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

async function saveMeal(capturedAt: string, digit: string) {
  const photo = preparedPhoto(digit, capturedAt);
  fixture.store(photo.id);
  const drafts = [{ key: photo.id, photos: [photo] }];
  await fixture.repository.saveDrafts(
    drafts,
    mealIdsFor(drafts),
    '2026-12-07T05:00:00.000Z',
  );
  return `meal-${photo.id}`;
}

test('an Undo queued at the original deadline cannot beat a delayed timer', async () => {
  jest.useFakeTimers({
    doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask'],
  });
  const mealId = await saveMeal('2026-12-07T03:34:10.000Z', 'a');
  await fixture.repository.deleteMeal(mealId, '2026-12-07T06:00:00.000Z');
  const started = Date.now();
  startMealUndo(fixture.session, fixture.repository, mealId);
  const restore = jest.spyOn(fixture.repository, 'undoDelete');
  const commit = jest.spyOn(fixture.repository, 'commitDelete');
  await act(async () => {
    jest.setSystemTime(started + DIET_UNDO_MS);
    expect(fixture.session.getState().pendingUndoMealId).toBe(mealId);
    expect(await undoMealDelete(fixture.session, fixture.repository)).toBe(
      false,
    );
  });
  expect(restore).not.toHaveBeenCalled();
  expect(commit).toHaveBeenCalledTimes(1);
  expect(commit).toHaveBeenCalledWith(mealId);
  expect(fixture.session.getState().pendingUndoMealId).toBeNull();
});

test('a timely durable Undo wins when the deadline passes while restoration settles', async () => {
  jest.useFakeTimers({
    doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask'],
  });
  const repository = fixture.repository;
  const mealId = await saveMeal('2026-12-07T03:34:10.000Z', 'a');
  await repository.deleteMeal(mealId, '2026-12-07T06:00:00.000Z');
  const restore = repository.undoDelete.bind(repository);
  let release!: () => void;
  const held = new Promise<void>(resolve => {
    release = resolve;
  });
  jest.spyOn(repository, 'undoDelete').mockImplementationOnce(async id => {
    await held;
    await restore(id);
  });
  const commit = jest.spyOn(repository, 'commitDelete');
  startMealUndo(fixture.session, repository, mealId);
  jest.advanceTimersByTime(DIET_UNDO_MS - 1);
  const admitted = undoMealDelete(fixture.session, repository);
  jest.advanceTimersByTime(1);
  expect(commit).not.toHaveBeenCalled();
  release();
  expect(await admitted).toBe(true);
  expect((await repository.readMeal(mealId))?.deletedAt).toBeNull();
  expect(commit).not.toHaveBeenCalled();
});
