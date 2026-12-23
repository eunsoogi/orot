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
        useMealDetailPhotoAdd(f.repository, mealId, detail),
      );
      let adding!: Promise<void>;
      await act(async () => {
        adding = view.result.current.addPhotos(4);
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
