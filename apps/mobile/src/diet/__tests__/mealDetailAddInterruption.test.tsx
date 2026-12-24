import '../testSupport/mockMealPhotoNative';
import '../testSupport/mockAlbumSelection';
import { act, renderHook, waitFor } from '@testing-library/react-native';
import { deferred } from '../../../test-support/deferred';
import { captureDisplayTransitions } from '../../../test-support/displayTransitions';
import { mealIdsFor } from '../dietRegistration';
import {
  mealPhotoNative,
  type MealPhotoImportResult,
} from '../mealPhotoNative';
import { dietScreenFixture } from '../testSupport/dietScreenSupport';
import { preparedPhoto, storedResult } from '../testSupport/dietTestSupport';
import { useMealDetailPhotoAdd } from '../useMealDetailPhotoAdd';

test.each(['inactive', 'background'] as const)(
  'a photo picked for an open meal while the app is %s joins the meal once',
  async phase => {
    const app = captureDisplayTransitions();
    const f = await dietScreenFixture();
    jest.mocked(mealPhotoNative).mockReturnValue(f.native);
    const first = preparedPhoto('a');
    f.store(first.id);
    const drafts = [{ key: first.id, photos: [first] }];
    await f.repository.saveDrafts(
      drafts,
      mealIdsFor(drafts),
      '2026-12-07T05:00:00.000Z',
    );
    const mealId = `meal-${first.id}`;
    const picker = deferred<MealPhotoImportResult[]>();
    jest.mocked(f.native.pickPhotos).mockReturnValueOnce(picker.promise);
    const added = storedResult('b');
    f.store(added.id);
    const detail = {
      setError: jest.fn(),
      write: async (operation: () => Promise<void>) => {
        await operation();
        return true;
      },
    };
    try {
      const view = await renderHook(() =>
        useMealDetailPhotoAdd(f.repository, mealId, detail, f.actions),
      );
      let adding!: Promise<void>;
      await act(async () => {
        adding = view.result.current.addPhotos();
      });
      await waitFor(() => expect(f.native.pickPhotos).toHaveBeenCalledTimes(1));
      await act(async () => app.move(phase));
      await act(async () => {
        picker.resolve([added]);
        await adding;
      });
      await act(async () => app.move('active'));
      const meal = await f.repository.readMeal(mealId);
      expect(meal?.photos.map(photo => photo.id).sort()).toEqual(
        [first.id, added.id].sort(),
      );
      expect(f.native.discardPhotos).not.toHaveBeenCalled();
    } finally {
      f.close();
      app.restore();
    }
  },
);

test('a duplicate check broken in the background is repeated for an open meal', async () => {
  const app = captureDisplayTransitions();
  const f = await dietScreenFixture();
  jest.mocked(mealPhotoNative).mockReturnValue(f.native);
  const first = preparedPhoto('a');
  const added = [storedResult('b'), storedResult('c')];
  f.store(first.id, ...added.map(photo => photo.id));
  const drafts = [{ key: first.id, photos: [first] }];
  await f.repository.saveDrafts(
    drafts,
    mealIdsFor(drafts),
    '2026-12-07T05:00:00.000Z',
  );
  const mealId = `meal-${first.id}`;
  jest.mocked(f.native.pickPhotos).mockResolvedValueOnce(added);
  const broken = deferred<void>();
  const check = jest
    .spyOn(f.repository, 'withoutRegistered')
    .mockImplementationOnce(async () => {
      await broken.promise;
      throw new Error('disk I/O error');
    });
  const detail = {
    setError: jest.fn(),
    write: async (operation: () => Promise<void>) => {
      await operation();
      return true;
    },
  };
  try {
    const view = await renderHook(() =>
      useMealDetailPhotoAdd(f.repository, mealId, detail, f.actions),
    );
    let adding!: Promise<void>;
    await act(async () => {
      adding = view.result.current.addPhotos();
    });
    await waitFor(() => expect(check).toHaveBeenCalledTimes(1));
    await act(async () => app.move('background'));
    await act(async () => broken.resolve());
    expect(check).toHaveBeenCalledTimes(1);
    await act(async () => {
      app.move('active');
      await adding;
    });
    expect(check).toHaveBeenCalledTimes(2);
    const meal = await f.repository.readMeal(mealId);
    expect(meal?.photos).toHaveLength(3);
    expect(detail.setError).not.toHaveBeenCalledWith(expect.any(String));
    expect(f.native.discardPhotos).not.toHaveBeenCalled();
  } finally {
    f.close();
    app.restore();
  }
});
