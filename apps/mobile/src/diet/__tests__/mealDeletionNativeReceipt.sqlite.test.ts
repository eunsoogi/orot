import { withMigratedDatabase } from '../../../test-support/withMigratedDatabase';
import { guardedNativeDatabase } from '../../storage/protectedReadEpoch';
import { createDietRepository } from '../dietRepository';
import { mealExportChoice } from '../mealPhotoExport';
import { fakeNative, preparedPhoto } from '../testSupport/dietTestSupport';

const date = '2026-12-07';
const now = '2026-12-07T12:00:00.000Z';

test.each([
  ['detail', 'committed'],
  ['selection', 'committed'],
  ['detail', 'unconfirmed'],
  ['selection', 'unconfirmed'],
] as const)(
  'the %s deletion distinguishes the native %s receipt from a bridge rejection',
  (route, receipt) =>
    withMigratedDatabase(async ({ database }) => {
      const native = fakeNative();
      let failNext = false;
      const owner = guardedNativeDatabase(
        database,
        undefined,
        async (work, observe) => {
          await database.transaction(work);
          if (failNext) {
            failNext = false;
            observe(receipt);
            throw new Error('Synthetic bridge completion rejection.');
          }
          observe('committed');
        },
      );
      const repository = createDietRepository(async () => owner, native.native);
      const photo = preparedPhoto('a');
      const kept = preparedPhoto('b');
      native.store(photo.id, kept.id);
      const drafts = [
        { key: 'selected', photos: [photo] },
        { key: 'kept', photos: [kept] },
      ];
      let next = 0;
      await repository.saveDrafts(
        drafts,
        () => ['selected', 'kept'][next++]!,
        now,
      );
      const selected = (
        await repository.loadDay(date, { from: date, to: date })
      ).meals.find(value => value.meal.id === 'selected')!;
      failNext = true;
      const deleting =
        route === 'detail'
          ? repository.deleteMeal('selected', now)
          : repository.deleteSelectedMeals(
              [mealExportChoice(selected, null)],
              now,
              () => true,
            );
      if (receipt === 'committed') {
        await expect(deleting).resolves.toBe(
          route === 'detail' ? undefined : true,
        );
        expect(native.files.has(photo.id)).toBe(false);
      } else {
        await expect(deleting).rejects.toThrow(
          'Synthetic bridge completion rejection.',
        );
        expect(native.files.has(photo.id)).toBe(true);
      }
      expect(
        (await database.execute('SELECT id FROM meal_entries ORDER BY id'))
          .rows,
      ).toEqual([{ id: 'kept' }]);
      expect(
        (await database.execute('SELECT id FROM meal_photos ORDER BY id')).rows,
      ).toEqual([{ id: kept.id }]);
      expect(native.files.has(kept.id)).toBe(true);
    }),
);
