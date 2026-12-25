import { materialValues } from '../../../aiFeatures/integration/materialValues';
import { notifyLocalDataCleared } from '../../../storage/localDataClearEvents';
import type { SqlDatabase } from '@orot/storage';
import {
  earlier,
  expectRecalculation,
  expectReuse,
  firstEnd,
  initialRecord,
  later,
  withMovingHealthFixture,
} from '../testSupport/healthToolLatency/movingHealthFixture';

const sample = {
  ...initialRecord,
  id: 'second-measurement',
  effectiveAt: '2026-11-20T16:45:00Z',
  value: { kind: 'quantity' as const, amount: 93, unit: 'kg' },
};

/** The values behind one item. An instant or an amount never hides in words. */
const typed = (
  { batch }: { batch: { items: readonly { content: string }[] } },
  index: number,
) => materialValues(batch.items[index]!.content);

test('an insert, update and deletion each invalidate a previously reused batch', async () => {
  await withMovingHealthFixture(async ({ records, call }) => {
    const first = await call(firstEnd);
    expectReuse(first, await call(later));
    await records.put('health_observation', sample);
    const insertedAt = '2026-11-20T17:02:00Z';
    const inserted = await call(insertedAt);
    expectRecalculation(inserted, insertedAt);
    expect(typed(inserted, 1)).toContain('"amount":93');
    await records.put('health_observation', {
      ...sample,
      value: { ...sample.value, amount: 94 },
    });
    const updatedAt = '2026-11-20T17:03:00Z';
    const updated = await call(updatedAt);
    expectRecalculation(updated, updatedAt);
    expect(typed(updated, 1)).toContain('"amount":94');
    await records.delete('health_observation', sample.id);
    const deletedAt = '2026-11-20T17:04:00Z';
    const deleted = await call(deletedAt);
    expectRecalculation(deleted, deletedAt);
    expect(typed(deleted, 1)).not.toContain(sample.effectiveAt);
    expect(typed(deleted, 1)).toContain('"sampleCount":1');
    expectReuse(deleted, await call('2026-11-20T17:05:00Z'));
  });
});

test('invalidating, revising and clearing staleness each force a new calculation', async () => {
  await withMovingHealthFixture(async ({ database, records, call }) => {
    await records.put('health_observation', sample);
    const first = await call(firstEnd);
    expect(typed(first, 1)).toContain(sample.effectiveAt);
    await database.execute(
      `INSERT INTO transcript_artifact_staleness
        (transcript_id, artifact_kind, artifact_id, superseded_segment_id, current_segment_id, invalidated_at)
       VALUES ('recording', 'health_observation', ?, 'old', 'new', ?)`,
      [sample.id, firstEnd],
    );
    const stale = await call(later);
    expectRecalculation(stale, later);
    expect(typed(stale, 1)).not.toContain(sample.effectiveAt);
    await database.execute(
      'UPDATE transcript_artifact_staleness SET invalidated_at = ? WHERE artifact_id = ?',
      [later, sample.id],
    );
    const revised = '2026-11-20T17:02:00Z';
    expectRecalculation(await call(revised), revised);
    await database.execute(
      'DELETE FROM transcript_artifact_staleness WHERE artifact_id = ?',
      [sample.id],
    );
    const restoredAt = '2026-11-20T17:03:00Z';
    const restored = await call(restoredAt);
    expectRecalculation(restored, restoredAt);
    expect(typed(restored, 1)).toContain(sample.effectiveAt);
  });
});

test('a deletion intent hides a still-stored symptom on the next request', async () => {
  await withMovingHealthFixture(async ({ database, records, call }) => {
    await records.put('symptom_entry', {
      id: 'legacy',
      status: 'active',
      effectiveAt: earlier,
      recordedAt: earlier,
      ingestedAt: earlier,
      provenance: initialRecord.provenance,
      reviewState: initialRecord.reviewState,
      description: 'Synthetic symptom',
    });
    const first = await call(firstEnd);
    expect(typed(first, 4)).toContain('Synthetic symptom');
    await database.execute(
      "INSERT INTO legacy_symptom_deleted (id) VALUES ('legacy')",
    );
    const next = await call(later);
    expectRecalculation(next, later);
    expect(typed(next, 4)).not.toContain('Synthetic symptom');
    expect(typed(next, 4)).toContain('"entryCount":0');
  });
});

// Intervene after SQLite has answered the period probe, before the normal
// reader can recheck its generation. Never replace an aggregate result.
function afterProof(database: SqlDatabase, run: () => Promise<void>) {
  const execute = database.execute;
  database.execute = async (sql, values) => {
    const result = await execute(sql, values);
    if (sql.includes('AS unchanged_period')) {
      database.execute = execute;
      await run();
    }
    return result;
  };
}

test('a deletion after the proof cannot publish the previous period or deleted values', async () => {
  await withMovingHealthFixture(async ({ database, records, call }) => {
    await records.put('health_observation', sample);
    const first = await call(firstEnd);
    expect(typed(first, 1)).toContain(sample.effectiveAt);
    afterProof(database, async () => {
      await records.delete('health_observation', sample.id);
    });
    const second = await call(later);
    expect(typed(second, 1)).not.toContain(sample.effectiveAt);
    expect(
      second.registry.resolve(second.batch.items[1]!)?.locator,
    ).toMatchObject({ window: { toExclusive: later } });
    expect(
      second.timeline.counts.aggregateStatements.quantities_measurements,
    ).toBeGreaterThan(0);
  });
});

test('a cancellation during the new proof rejects before exposing a cache hit', async () => {
  await withMovingHealthFixture(async ({ database, call }) => {
    const first = await call(firstEnd);
    const controller = new AbortController();
    afterProof(database, async () => controller.abort());
    await expect(call(later, {}, undefined, controller.signal)).rejects.toThrow(
      'cancelled',
    );
    expectReuse(first, await call(later));
  });
});

test('an unavailable boundary proof falls back to the new window', async () => {
  await withMovingHealthFixture(async ({ database, call }) => {
    await call(firstEnd);
    const fail = jest.fn(async () => {
      throw new Error('Synthetic probe failure');
    });
    afterProof(database, fail);
    expectRecalculation(await call(later), later);
    expect(fail).toHaveBeenCalledTimes(1);
  });
});

test('a clear notice during a successful proof retires the old reader selection', async () => {
  await withMovingHealthFixture(async ({ database, call }) => {
    await call(firstEnd);
    afterProof(database, async () => notifyLocalDataCleared());
    expectRecalculation(await call(later), later);
  });
});
