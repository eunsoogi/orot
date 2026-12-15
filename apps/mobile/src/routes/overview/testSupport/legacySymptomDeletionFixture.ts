import type { RecordRepository } from '@orot/storage';
import { removeLegacySymptom } from '../../legacySymptomDeletion';

/** Add a real legacy symptom outside the report interval without changing the cited row. */
export async function prepareLegacySymptomCollision(
  repo: RecordRepository,
  id: string,
) {
  const at = '2012-01-01T00:00:00Z';
  await repo.put('symptom_entry', {
    id,
    description: 'Synthetic symptom outside the report period',
    status: 'active',
    effectiveAt: at,
    recordedAt: at,
    ingestedAt: at,
    provenance: { origin: 'user_reported', sourceRecordIds: [] },
    reviewState: { status: 'unreviewed' },
  });
  return async () => {
    expect(
      await removeLegacySymptom(repo, { deleteSymptom: async () => {} }, id),
    ).toBe(true);
    expect(await repo.get('symptom_entry', id)).toBeNull();
    expect(await repo.get('health_observation', id)).not.toBeNull();
  };
}
