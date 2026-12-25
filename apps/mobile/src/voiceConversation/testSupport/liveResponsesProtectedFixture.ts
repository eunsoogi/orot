import type { reviewLiveRegisteredRead } from '../../voiceSettings/liveRegisteredReadConsent';
import {
  createRecordRepository,
  runMigrations,
  type SqlDatabase,
} from '@orot/storage';
import { healthObservation } from '../../../../../packages/storage/__tests__/localQueryTestSupport';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { localData } from '../../aiFeatures/integration/testSupport/featureServiceFixtures';
import { guardedNativeDatabase } from '../../storage/protectedReadEpoch';
import { createLiveHealthProofLease } from '../../healthEvidence/healthContext/liveHealthProofLease';
import { createHealthContextReader } from '../../healthEvidence/healthContext/reader';
/** Three synthetic heart rates of the last days. */
async function seedRecentHeartRates(database: SqlDatabase) {
  const records = createRecordRepository(database);
  const measurement = healthObservation(
    'synthetic-health-id',
    'heart_rate',
    new Date(Date.now() - 86_400_000).toISOString(),
  );
  const observation = { ...measurement, ingestedAt: new Date().toISOString() };
  await records.put('health_observation', observation);
  for (const day of [2, 3]) {
    const row = healthObservation(
      'synthetic-health-id-' + day,
      'heart_rate',
      new Date(Date.now() - day * 86_400_000).toISOString(),
    );
    await records.put('health_observation', {
      ...row,
      ingestedAt: observation.ingestedAt,
    });
  }
}

export async function fixture(seed = seedRecentHeartRates) {
  const db = openSqliteTestDatabase(':memory:');
  const database = guardedNativeDatabase(db.database);
  await runMigrations(database);
  const records = createRecordRepository(database);
  await seed(database);
  const read = jest.fn(createHealthContextReader(database));
  let ownsProtectedRead = true;
  const borrowLiveHealthProof = createLiveHealthProofLease(
    database,
    owner => owner === database && ownsProtectedRead,
  );
  const noArtifactRead = jest.fn(async (): Promise<never> => {
    throw new Error('Live tool preparation must not read artifacts');
  });
  return {
    database,
    records,
    openData: async () => ({
      ...localData([]).data,
      readHealthContext: read,
      borrowLiveHealthProof,
      summaryArtifactDiscovery: noArtifactRead,
      conversationArtifactDiscovery: noArtifactRead,
      researchArtifactDiscovery: noArtifactRead,
    }),
    read,
    close: db.close,
    revokeDbOwner() {
      ownsProtectedRead = false;
    },
  };
}

/** These lifecycle fixtures replace Settings but retain the exact stock read fence. */
export async function mockAllowedLiveRead({
  request,
  current,
}: Parameters<typeof reviewLiveRegisteredRead>[1]) {
  return { status: 'allowed', current, request } as const;
}
