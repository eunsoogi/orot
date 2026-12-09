import { mealIdsFor } from '../dietRegistration';
import type { dietScreenFixture } from './dietScreenSupport';
import { preparedPhoto } from './dietTestSupport';

type Fixture = Awaited<ReturnType<typeof dietScreenFixture>>;

/**
 * Saves one synthetic meal with `count` photos taken at `capturedAt` (UTC, shown at +09:00).
 * Photos listed in `lost` have no files, as after a restore without them.
 */
export async function saveExportMeal(
  fixture: Fixture,
  capturedAt: string,
  count: number,
  lost: readonly number[] = [],
) {
  const photos = Array.from({ length: count }, () => {
    const photo = preparedPhoto('0', capturedAt);
    const hex = photo.id.split('-').join('');
    return { ...photo, contentHash: `sha256:${hex}${hex}` };
  });
  fixture.store(
    ...photos.filter((_, index) => !lost.includes(index)).map(p => p.id),
  );
  const drafts = [{ key: photos[0]!.id, photos }];
  await fixture.repository.saveDrafts(
    drafts,
    mealIdsFor(drafts),
    '2026-12-07T05:00:00.000Z',
  );
  return { mealId: `meal-${photos[0]!.id}`, photoIds: photos.map(p => p.id) };
}
