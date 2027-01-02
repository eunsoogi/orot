import '../testSupport/mockMealPhotoNative';
import '../testSupport/mockAlbumSelection';
import '../../../test-support/mocks/navigationLeaveRegistration';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { deferred } from '../../../test-support/deferred';
import { MealDetailRoute } from '../MealDetailRoute';
import { DietHomeScreen } from '../testSupport/dietHomeScreen';
import {
  DietProviders,
  dietScreenFixture,
} from '../testSupport/dietScreenSupport';
import { mealIdsFor } from '../dietRegistration';
import {
  mealPhotoNative,
  type MealPhotoImportResult,
} from '../mealPhotoNative';
import { preparedPhoto, storedResult } from '../testSupport/dietTestSupport';

const failed = (position: number): MealPhotoImportResult => ({
  status: 'failed',
  reason: 'read_failed',
  retryId: `failed-${position}`,
  position,
});

test.each([
  'detail-commit',
  'detail-rollback',
  'detail-relink',
  'home-commit',
  'home-rollback',
] as const)(
  'cancel settles only actually accepted retry handles: %s',
  async mode => {
    const fixture = await dietScreenFixture();
    const detail = mode.startsWith('detail');
    const relink = mode === 'detail-relink';
    const rollback = mode.endsWith('rollback');
    const original = preparedPhoto('a');
    const lost = preparedPhoto('b');
    const now = '2026-12-07T05:00:00.000Z';
    if (detail) {
      fixture.store(original.id);
      const drafts = [{ key: original.id, photos: [original] }];
      await fixture.repository.saveDrafts(drafts, mealIdsFor(drafts), now);
      fixture.session.update({ openMealId: `meal-${original.id}` });
    }
    if (relink) {
      fixture.store(lost.id);
      const drafts = [{ key: lost.id, photos: [lost] }];
      await fixture.repository.saveDrafts(drafts, mealIdsFor(drafts), now);
      fixture.files.delete(lost.id);
    }
    const recovered = storedResult('b');
    const unowned = storedResult('c');
    fixture.enqueue(relink ? [failed(1), failed(2)] : [failed(1)]);
    const retryPickedPhotos = jest.fn(async () => {
      fixture.store(recovered.id);
      if (relink) fixture.store(unowned.id);
      return relink ? [recovered, unowned] : [recovered];
    });
    const releasePickedPhotos = jest.fn(async () => undefined);
    Object.assign(fixture.native, { retryPickedPhotos, releasePickedPhotos });
    jest.mocked(mealPhotoNative).mockReturnValue(fixture.native);
    const Route = detail ? MealDetailRoute : DietHomeScreen;
    const view = await render(
      <DietProviders repository={fixture.repository} session={fixture.session}>
        <Route actions={fixture.actions} />
      </DietProviders>,
    );
    const gate = deferred<void>();
    const admitted = deferred<void>();
    try {
      const addId = detail ? 'diet-meal-add-photo' : 'diet-add';
      await fireEvent.press(await screen.findByTestId(addId));
      await waitFor(() =>
        expect(screen.getByTestId('diet-album-retry-1')).toBeEnabled(),
      );
      const originalTransaction = fixture.database.transaction;
      const target = relink
        ? 'UPDATE meal_photos SET id'
        : detail
          ? 'INSERT INTO meal_photos'
          : 'INSERT INTO meal_entries';
      jest
        .spyOn(fixture.database, 'transaction')
        .mockImplementation(operation =>
          originalTransaction(async transaction => {
            let changed = false;
            await operation({
              ...transaction,
              async execute(query, parameters) {
                const result = await transaction.execute(query, parameters);
                if (query.startsWith(target)) changed = true;
                return result;
              },
            });
            if (changed) {
              admitted.resolve();
              await gate.promise;
              if (rollback) throw new Error('synthetic transaction rollback');
            }
          }),
        );
      await fireEvent.press(
        screen.getByTestId(
          relink ? 'diet-album-retry-all' : 'diet-album-retry-1',
        ),
      );
      await act(async () => admitted.promise);
      await fireEvent.press(
        await screen.findByRole('button', { name: '사진 추가 취소' }),
      );
      expect(screen.getByTestId(addId)).toBeDisabled();
      expect(releasePickedPhotos).not.toHaveBeenCalled();
      await act(async () => gate.resolve());
      await waitFor(() => expect(screen.getByTestId(addId)).toBeEnabled());
      expect(fixture.actions.push).not.toHaveBeenCalled();
      if (rollback) {
        expect(screen.getByTestId('diet-album-retry-1')).toBeEnabled();
        expect(releasePickedPhotos).not.toHaveBeenCalled();
        await waitFor(() =>
          expect(fixture.files.has(recovered.id)).toBe(false),
        );
        if (detail)
          expect(
            (
              await fixture.repository.readMeal(`meal-${original.id}`)
            )?.photos.map(photo => photo.id),
          ).toEqual([original.id]);
        else
          expect(
            await fixture.repository.readMeal(`meal-${recovered.id}`),
          ).toBeNull();
      } else {
        expect(releasePickedPhotos).toHaveBeenCalledTimes(1);
        expect(releasePickedPhotos).toHaveBeenCalledWith(['failed-1']);
        expect(screen.queryByTestId('diet-album-retry-1')).toBeNull();
        expect(fixture.files.has(recovered.id)).toBe(true);
        if (relink) {
          expect(
            (await fixture.repository.readMeal(`meal-${lost.id}`))?.photos.map(
              photo => photo.id,
            ),
          ).toEqual([recovered.id]);
          expect(
            (
              await fixture.repository.readMeal(`meal-${original.id}`)
            )?.photos.map(photo => photo.id),
          ).toEqual([original.id]);
          expect(screen.getByTestId('diet-album-retry-2')).toBeEnabled();
          await waitFor(() =>
            expect(fixture.files.has(unowned.id)).toBe(false),
          );
        } else if (detail) {
          expect(
            (
              await fixture.repository.readMeal(`meal-${original.id}`)
            )?.photos.map(photo => photo.id),
          ).toEqual([original.id, recovered.id]);
        } else {
          expect(
            (
              await fixture.repository.readMeal(`meal-${recovered.id}`)
            )?.photos.map(photo => photo.id),
          ).toEqual([recovered.id]);
        }
      }
    } finally {
      gate.resolve();
      await view.unmount();
      fixture.close();
      jest.restoreAllMocks();
    }
  },
);
