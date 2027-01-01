import { appendAlbumRetryDrafts } from '../albumRetryDrafts';
import { suggestMealDrafts } from '../mealRegistration';
import { dietScreenFixture } from '../testSupport/dietScreenSupport';
import { preparedPhoto } from '../testSupport/dietTestSupport';

test('retry discards only new copies matching staged or already committed photos', async () => {
  const fixture = await dietScreenFixture();
  const staged = preparedPhoto('a');
  const committed = preparedPhoto('b');
  const duplicateStaged = preparedPhoto('a');
  const duplicateSaved = preparedPhoto('b');
  const recovered = preparedPhoto('c');
  fixture.store(
    staged.id,
    committed.id,
    duplicateStaged.id,
    duplicateSaved.id,
    recovered.id,
  );
  try {
    await fixture.repository.saveDrafts(
      suggestMealDrafts([committed]),
      () => 'committed',
      '2026-12-07T03:00:00.000Z',
    );
    const prior = suggestMealDrafts([staged]);
    const result = await appendAlbumRetryDrafts({
      repository: fixture.repository,
      photos: [duplicateStaged, duplicateSaved, recovered],
      current: () => prior,
      manuallyEdited: () => false,
      ready: async () => true,
    });
    expect(
      result?.drafts.flatMap(draft => draft.photos).map(photo => photo.id),
    ).toEqual([staged.id, recovered.id]);
    expect(result?.registered).toBe(1);
    expect([...fixture.files].sort()).toEqual(
      [staged.id, committed.id, recovered.id].sort(),
    );
    expect(
      (await fixture.repository.readMeal('committed'))?.photos.map(
        photo => photo.id,
      ),
    ).toEqual([committed.id]);
  } finally {
    fixture.close();
  }
});
