import '../../../test-support/mocks/conversationExecution';
import { createRecordRepository, type SqlDatabase } from '@orot/storage';
import { healthObservation } from '../../../../../packages/storage/__tests__/localQueryTestSupport';
import type { AnswerReads } from '../../aiFeatures/integration/answerReads';
import { readHealthContextGeneration } from '../../healthEvidence/healthContext/generation';
import {
  readRecordDeleted,
  refuseSnapshotOfDeletedRecord,
  saveWaitingReads,
} from '../conversationWaitingReads';
import { launch } from '../testSupport/deletedMemoryText';
import { starts } from '../testSupport/freshStarts';
import { owner, saveWork } from '../testSupport/recoveryOfMemory';

const at = '2026-10-02T01:00:00Z';
const symptom = (id: string, startedAt: string) => ({
  id,
  effectiveAt: startedAt,
  recordedAt: at,
  ingestedAt: at,
  provenance: {
    origin: 'user_reported' as const,
    sourceRecordIds: [id],
  },
  reviewState: { status: 'unreviewed' as const },
  description: 'Synthetic symptom',
  status: 'active' as const,
});
const observation = (id: string, concept: string, effectiveAt = at) => ({
  ...healthObservation(id, concept, effectiveAt),
  recordedAt: at,
  ingestedAt: at,
});

async function seeded(database: SqlDatabase, cutoff?: string) {
  await launch(database);
  const records = createRecordRepository(database);
  for (const record of [
    observation('read', 'heart_rate'),
    observation('second', 'heart_rate'),
    observation('other kind', 'body_mass'),
    observation('outside', 'heart_rate', '2026-09-01T01:00:00Z'),
  ])
    await records.put('health_observation', record);
  await records.put('symptom_entry', symptom('symptom', at));
  await saveWork(database, 'running', 'active', 'Other', [
    owner('running', 1, false),
  ]);
  const { deletionGeneration, mutationGeneration } =
    await readHealthContextGeneration(database);
  return inspect(database, deletionGeneration, mutationGeneration, cutoff);
}

/** What the check says about an answer that read the periods at this count. */
function inspect(
  database: SqlDatabase,
  deletionGeneration: number,
  mutationGeneration?: number,
  cutoff?: string,
) {
  const records = createRecordRepository(database);
  const read = (topic: 'measurements' | 'symptoms'): AnswerReads => ({
    records: [],
    periods: [
      {
        scope: {
          kind: 'health_context_period',
          version: 1,
          topic,
          window: {
            fromInclusive: '2026-10-01T00:00:00Z',
            toExclusive: '2026-10-05T00:00:00Z',
            timeZone: 'UTC',
            ...(cutoff && { dataAvailableThrough: cutoff }),
          },
        },
        ...(topic === 'measurements'
          ? { measurementKinds: ['heart_rate'] }
          : {}),
        deletionGeneration,
        mutationGeneration,
      },
    ],
  });
  /** Whether a copy of the answer may be kept now. */
  const kept = (topic: 'measurements' | 'symptoms') =>
    database
      .transaction(tx =>
        refuseSnapshotOfDeletedRecord(tx, 'running', read(topic)),
      )
      .then(
        () => true,
        () => false,
      );
  const status = (value: string) =>
    database.execute(
      "UPDATE conversation_requests SET status = ? WHERE id = 'running'",
      [value],
    );
  const seen = async () =>
    (
      await database.execute(
        'SELECT * FROM recent_record_deletions WHERE request_id IS NULL',
      )
    ).rows;
  return {
    ...{ records, read, kept, status, seen },
    generation: deletionGeneration,
  };
}

test('only a deleted record of a period that the running answer read refuses its copy', () =>
  starts(async database => {
    const f = await seeded(database);
    await f.records.delete('health_observation', 'outside');
    await f.records.delete('health_observation', 'other kind');
    expect(await f.kept('measurements')).toBe(true);
    expect(await f.kept('symptoms')).toBe(true);
    // The fence hides the symptom before its row goes.
    await database.execute(
      "INSERT INTO legacy_symptom_deleted (id) VALUES ('symptom')",
    );
    expect(await f.kept('symptoms')).toBe(false);
    expect(await f.kept('measurements')).toBe(true);
    await f.records.delete('health_observation', 'read');
    expect(await f.kept('measurements')).toBe(false);
    // What it needs to tell them apart holds no value.
    expect(JSON.stringify(await f.seen())).not.toMatch(
      /Synthetic|"id"|provenance/u,
    );
  }));

test('an answer that waited and runs again is asked only about later deletions', () =>
  starts(async database => {
    const f = await seeded(database);
    await database.transaction(tx =>
      saveWaitingReads(tx, 'running', f.read('measurements')),
    );
    await f.status('interrupted');
    await f.records.delete('health_observation', 'outside');
    await f.status('active');
    expect(await f.kept('measurements')).toBe(true);
    await f.records.delete('health_observation', 'second');
    expect(await f.kept('measurements')).toBe(false);
  }));

test('a deletion that nothing recorded refuses the copy', () =>
  starts(async database => {
    const f = await seeded(database);
    await f.records.delete('health_observation', 'outside');
    await database.execute('DELETE FROM recent_record_deletions');
    expect(await f.kept('measurements')).toBe(false);
  }));

test('a period of an earlier answer is asked only about deletions since the app started', () => {
  let f: Awaited<ReturnType<typeof seeded>>;
  return starts(
    async database => {
      f = await seeded(database);
      await f.records.delete('health_observation', 'outside');
      expect(await f.seen()).toHaveLength(1);
    },
    async database => {
      await launch(database);
      f = inspect(database, f.generation);
      expect(await f.seen()).toEqual([]);
      expect(await f.kept('measurements')).toBe(true);
      await f.records.delete('health_observation', 'read');
      expect(await f.kept('measurements')).toBe(false);
    },
  );
});

test.each([
  ['read', '2026-09-01T01:00:00Z', false],
  ['outside', at, true],
] as const)(
  'deleting a relocated %s record uses its placement at read time',
  (id, movedTo, kept) =>
    starts(async database => {
      const f = await seeded(database);
      await database.transaction(tx =>
        saveWaitingReads(tx, 'running', f.read('measurements')),
      );
      await f.status('interrupted');
      await f.records.put(
        'health_observation',
        observation(id, 'heart_rate', movedTo),
      );
      expect(await f.kept('measurements')).toBe(true);
      await f.records.delete('health_observation', id);
      expect(await f.kept('measurements')).toBe(kept);
      expect(await readRecordDeleted(database, 'running')).toBe(!kept);
    }),
);

test.each([
  ['a read row edited in place', 'read', '2026-10-09T00:00:00Z', false],
  ['a later row imported now', 'new', '2026-10-09T00:00:00Z', true],
  ['a later row with a backdated import', 'new', at, true],
] as const)(
  'deletion of %s uses the membership of the original read',
  (_, id, ingestedAt, kept) =>
    starts(async database => {
      const f = await seeded(database, '2026-10-05T00:00:00Z');
      await database.transaction(tx =>
        saveWaitingReads(tx, 'running', f.read('measurements')),
      );
      await f.status('interrupted');
      await f.records.put('health_observation', {
        ...observation(id, 'heart_rate'),
        ingestedAt,
        value: { kind: 'quantity', amount: 81, unit: 'bpm' },
      });
      expect(await f.kept('measurements')).toBe(true);
      await f.records.delete('health_observation', id);
      expect(await f.kept('measurements')).toBe(kept);
      expect(await readRecordDeleted(database, 'running')).toBe(!kept);
    }),
);
