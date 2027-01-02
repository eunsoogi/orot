import { appRecordsForegroundFixture } from '../../../test-support/appRecordsForegroundFixture';
import { readProtectedRecentMaterialPage } from '../../generatedReports/certifiedRecentMaterialPage';
import { readSavedLocalMemoryDatabase } from '../../memory/savedLocalMemories';
import { readCommittedRecentSourcePage } from '../../storage/committedRecentSourcePage';
import {
  sourceDeletionDetailsInDispatch,
  subscribeLocalSourceDeletion,
} from '../../storage/localDataClearEvents';
import { commonObservationRecordId } from '../commonObservations/mapper';
import { syncCommonObservationChanges } from '../commonObservations/sync';
import { healthKitSample } from '../commonObservations/testSupport';
import { observedAt, page } from '../commonObservations/testSupport/sync';
import type { HealthKitNativeModule } from '../types';

const seedTime = '2026-12-01T00:00:00.000Z';

function workoutSamples(offset: number, count: number, durationMinutes = 30) {
  return Array.from({ length: count }, (_, index) => {
    const seq = offset + index;
    const uuid =
      '00000000-0000-4000-8000-' + seq.toString(16).padStart(12, '0');
    const startMs = Date.UTC(2025, 0) + seq * 3600_000;
    return healthKitSample('workouts', {
      id: uuid,
      startDate: new Date(startMs).toISOString(),
      endDate: new Date(startMs + durationMinutes * 60_000).toISOString(),
      value: durationMinutes,
    });
  });
}

async function runConcurrentForegroundReads(
  database: Awaited<ReturnType<typeof appRecordsForegroundFixture>>['database'],
) {
  const signal = new AbortController().signal;
  const [media, material, memory] = await Promise.all([
    readCommittedRecentSourcePage(database),
    readProtectedRecentMaterialPage(
      { database, isCurrent: () => true },
      undefined,
      { signal, isCurrent: () => true },
    ),
    readSavedLocalMemoryDatabase(database, () => true),
  ]);
  expect(media.length).toBeGreaterThan(0);
  expect(material.kind).toBe('complete');
  if (material.kind !== 'complete') throw new Error('Expected complete page.');
  expect(material.rows.length).toBeGreaterThan(0);
  expect(memory.length).toBeGreaterThan(0);
}

// As in the original synchronous-control fixture, the SQL budget covers
// domain statements. The official worker also executes owned transaction
// controls asynchronously; retain their real cost as a separate observation.
function observeSqlCost(
  db: Awaited<ReturnType<typeof appRecordsForegroundFixture>>['db'],
  phase: string,
) {
  const cost = { worker: 0, ownedControls: 0, workerMs: 0 };
  db.observeWorker((_sql, elapsedMs, ownedControl) => {
    cost.worker++;
    cost.workerMs += elapsedMs;
    if (ownedControl) cost.ownedControls++;
  });
  return () => {
    db.observeWorker();
    console.info('synthetic workout SQL cost', { phase, ...cost });
    return cost;
  };
}

test('batches mixed existing, modified, and new 200-workout pages with bounded SQL under concurrent foreground reads', async () => {
  const { db, database, repository } = await appRecordsForegroundFixture(false);
  const events: Array<{
    ids: ReadonlySet<string>;
    editedIds: string[];
  }> = [];
  const unsubscribe = subscribeLocalSourceDeletion((_source, ids) => {
    const details = sourceDeletionDetailsInDispatch();
    const editedIds = details?.records
      ? [...details.records.entries()]
          .filter(([, record]) => Boolean(record.later?.length))
          .map(([id]) => id)
      : [];
    events.push({ ids: new Set(ids ?? []), editedIds });
  });
  try {
    const initial = workoutSamples(0, 2, 30);
    await syncCommonObservationChanges({
      feature: 'workouts',
      repository,
      healthKit: {
        querySampleChanges: (async () =>
          page({
            addedSamples: initial,
            cursor: 'seed-2',
            hasMore: false,
          })) as HealthKitNativeModule['querySampleChanges'],
      },
      permissionPreviouslyRequested: true,
      now: () => seedTime,
    });
    events.length = 0;

    const sqlCountCost = observeSqlCost(db, 'mixed-200');

    const mixedSamples = [
      initial[0]!,
      workoutSamples(1, 1, 45)[0]!,
      ...workoutSamples(2, 198, 30),
    ];
    const writer = syncCommonObservationChanges({
      feature: 'workouts',
      repository,
      healthKit: {
        querySampleChanges: (async () =>
          page({
            addedSamples: mixedSamples,
            cursor: 'mixed-200',
            hasMore: false,
          })) as HealthKitNativeModule['querySampleChanges'],
      },
      permissionPreviouslyRequested: true,
      now: () => observedAt,
    });
    await new Promise<void>(resolve => setImmediate(() => resolve()));
    const [result] = await Promise.all([
      writer,
      runConcurrentForegroundReads(database),
    ]);
    const sqlCount = sqlCountCost();

    expect(result).toMatchObject({
      status: 'complete',
      upserted: 199,
      deleted: 0,
    });
    expect(sqlCount.worker - sqlCount.ownedControls).toBeLessThan(80);
    const unchangedId = commonObservationRecordId('workouts', initial[0]!.id);
    const editedId = commonObservationRecordId('workouts', initial[1]!.id);
    expect(
      (await repository.get('health_observation', unchangedId))?.ingestedAt,
    ).toBe(seedTime);
    const editedRow = await repository.get('health_observation', editedId);
    expect(editedRow?.ingestedAt).toBe(observedAt);
    expect(editedRow?.value).toMatchObject({ kind: 'quantity', amount: 45 });
    expect(events).toHaveLength(1);
    expect(events[0]!.ids.has(editedId)).toBe(true);
    expect(events[0]!.editedIds).toEqual([editedId]);
  } finally {
    unsubscribe();
    await db.close();
  }
}, 30_000);

test('batches unchanged 200-workout replays and delete-bearing pages with bounded SQL under concurrent reads', async () => {
  const { db, database, repository } = await appRecordsForegroundFixture(false);
  const removedIds: string[] = [];
  const unsubscribe = subscribeLocalSourceDeletion((_source, ids) => {
    if (ids) removedIds.push(...ids);
  });
  try {
    const initial = workoutSamples(0, 200, 30);
    await syncCommonObservationChanges({
      feature: 'workouts',
      repository,
      healthKit: {
        querySampleChanges: (async () =>
          page({
            addedSamples: initial,
            cursor: 'seed-200',
            hasMore: false,
          })) as HealthKitNativeModule['querySampleChanges'],
      },
      permissionPreviouslyRequested: true,
      now: () => seedTime,
    });
    removedIds.length = 0;

    const replaySqlCost = observeSqlCost(db, 'replay-200');
    const replayWriter = syncCommonObservationChanges({
      feature: 'workouts',
      repository,
      healthKit: {
        querySampleChanges: (async () =>
          page({
            addedSamples: initial,
            cursor: 'replay-200',
            hasMore: false,
          })) as HealthKitNativeModule['querySampleChanges'],
      },
      permissionPreviouslyRequested: true,
      now: () => observedAt,
    });
    await new Promise<void>(resolve => setImmediate(() => resolve()));
    const [replayResult] = await Promise.all([
      replayWriter,
      runConcurrentForegroundReads(database),
    ]);
    const replaySql = replaySqlCost();

    expect(replayResult).toMatchObject({
      status: 'empty',
      upserted: 0,
      deleted: 0,
    });
    expect(replaySql.worker - replaySql.ownedControls).toBeLessThan(60);
    expect(removedIds).toEqual([]);

    const deletePageSqlCost = observeSqlCost(db, 'delete-200');
    const deleteWriter = syncCommonObservationChanges({
      feature: 'workouts',
      repository,
      healthKit: {
        querySampleChanges: (async () =>
          page({
            addedSamples: workoutSamples(200, 200, 30),
            deletedSampleIds: [initial[0]!.id],
            cursor: 'delete-200',
            hasMore: false,
          })) as HealthKitNativeModule['querySampleChanges'],
      },
      permissionPreviouslyRequested: true,
      now: () => observedAt,
    });
    await new Promise<void>(resolve => setImmediate(() => resolve()));
    const [deleteResult] = await Promise.all([
      deleteWriter,
      runConcurrentForegroundReads(database),
    ]);
    const deletePageSql = deletePageSqlCost();

    expect(deleteResult).toMatchObject({
      status: 'complete',
      upserted: 200,
      deleted: 1,
    });
    expect(deletePageSql.worker - deletePageSql.ownedControls).toBeLessThan(80);
    expect(removedIds).toContain(
      commonObservationRecordId('workouts', initial[0]!.id),
    );
  } finally {
    unsubscribe();
    await db.close();
  }
}, 30_000);
