import {
  isCurrentLocalAgentMemoryDatabase,
  openLocalAgentMemoryDatabase,
} from '../../storage/secureDatabase';
import { commitObservedCommonPage } from '../commonObservations/commitObservedCommonPage';
import {
  mapCommonObservationSample,
  toCommonObservationRecord,
} from '../commonObservations/mapper';
import type { CommonObservationRepository } from '../commonObservations/syncOptions';
import { healthKitSample } from '../commonObservations/testSupport';
import type { CommonObservationFeature } from '../commonObservations/types';
import { bindRecordsObservationImportOwner } from '../recordsObservationCommits';

type RecordSeed = Readonly<{ id: string; at: string; bpm?: number }>;
const syntheticID = 'ddf7ba32-add8-431a-a41a-01b6b2aaf65d';

export function observation(
  feature: CommonObservationFeature,
  seed: RecordSeed,
) {
  const sample = mapCommonObservationSample(
    feature,
    healthKitSample(feature, {
      id: seed.id,
      startDate: seed.at,
      endDate:
        feature === 'workouts'
          ? new Date(Date.parse(seed.at) + 60_000).toISOString()
          : seed.at,
      value: seed.bpm ?? (feature === 'workouts' ? 1 : 72),
    }),
  );
  if (sample.status !== 'mapped')
    throw new Error('Invalid synthetic observation');
  return toCommonObservationRecord(
    sample.observation,
    sample.observation.endDate,
  );
}

export async function commitRecordsSamples(
  repository: CommonObservationRepository,
  feature: CommonObservationFeature,
  seeds: readonly RecordSeed[],
  deletedIds = new Set<string>(),
) {
  await commitObservedCommonPage({
    repository,
    feature,
    candidates: seeds.map(seed => observation(feature, seed)),
    deletedIds,
    cursorToCommit: 'committed-fixture-' + (seeds[0]?.id ?? 'deletion'),
    checkpointKey: 'records-fixture-' + feature,
    now: () => new Date().toISOString(),
    assertCurrent() {},
  });
}

export async function deleteRecordsSamples(
  repository: CommonObservationRepository,
  feature: CommonObservationFeature,
  seeds: readonly RecordSeed[],
) {
  const ids = new Set(seeds.map(seed => observation(feature, seed).id));
  await commitRecordsSamples(repository, feature, [], ids);
}

export async function bindFixtureRecordsRepository(repository: object) {
  const database = await openLocalAgentMemoryDatabase();
  bindRecordsObservationImportOwner(repository, database, () =>
    isCurrentLocalAgentMemoryDatabase(database),
  );
}

export async function commitFixtureRecordsWorkoutWake(
  repository: CommonObservationRepository,
  feature: 'workouts' | 'heartRate',
) {
  await bindFixtureRecordsRepository(repository);
  return commitRecordsSamples(repository, feature, [
    { id: syntheticID, at: new Date(Date.now() - 70 * 60_000).toISOString() },
  ]);
}
