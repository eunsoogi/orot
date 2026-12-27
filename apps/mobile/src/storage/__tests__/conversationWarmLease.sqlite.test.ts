import { withMigratedDatabase } from '../../../test-support/withMigratedDatabase';
import { createConversationArtifactStorage } from '../conversationArtifactStorage';

test('warm proof is read-only, leases must match the exact live pointer and generation', async () => {
  await withMigratedDatabase(async ({ database }) => {
    const storage = createConversationArtifactStorage(database);
    const signal = new AbortController().signal;
    const at = '2035-01-01T00:00:00.000Z';
    const model = { providerId: 'synthetic', modelId: 'first' };
    const prior = await storage.continuousSession(
      model,
      'synthetic-one',
      at,
      signal,
    );
    await expect(storage.validateWarmLease(model, prior, signal)).resolves.toBe(
      true,
    );
    await expect(
      storage.validateWarmLease(model, { ...prior, version: 5 }, signal),
    ).resolves.toBe(false);
    const controller = new AbortController();
    controller.abort();
    await expect(
      storage.validateWarmLease(model, prior, controller.signal),
    ).resolves.toBe(false);

    const different = { ...model, modelId: 'second' };
    const current = await storage.continuousSession(
      different,
      'synthetic-two',
      at,
      signal,
    );
    await expect(storage.validateWarmLease(model, prior, signal)).resolves.toBe(
      false,
    );
    await expect(
      storage.validateWarmLease(different, current, signal),
    ).resolves.toBe(true);
    const pointer = await database.execute(
      'SELECT session_id FROM conversation_active_model',
    );
    expect(pointer.rows).toEqual([{ session_id: current.id }]);

    await storage.deleteSession(current.id);
    await expect(
      storage.validateWarmLease(different, current, signal),
    ).resolves.toBe(false);
    const counts = await database.execute(
      'SELECT count(*) AS count FROM conversation_artifact_sessions',
    );
    expect(counts.rows).toEqual([{ count: 1 }]); // no replacement or resurrection
  });
});

test('only the check after a write accepts the request that a stop interrupted', async () => {
  await withMigratedDatabase(async ({ database }) => {
    const storage = createConversationArtifactStorage(database);
    const signal = new AbortController().signal;
    const at = '2035-01-01T00:00:00.000Z';
    const model = { providerId: 'synthetic', modelId: 'first' };
    const lease = await storage.continuousSession(model, 'one', at, signal);
    await storage.startRequest({
      id: 'request',
      question: 'Synthetic question',
      createdAt: at,
      sessionId: lease.id,
      sessionVersion: lease.version,
    });
    const check = (afterWrite?: boolean, of = model, request = 'request') =>
      storage.validateWarmLease(of, lease, signal, request, afterWrite);
    const become = (status: string) =>
      database.execute('UPDATE conversation_requests SET status=?', [status]);
    expect([await check(), await check(true)]).toEqual([true, true]);
    await become('interrupted');
    expect([await check(), await check(true)]).toEqual([false, true]);
    const other = { ...model, modelId: 'second' };
    expect(await check(true, other)).toBe(false);
    expect(await check(true, model, 'another')).toBe(false);
    await become('cancelled');
    expect(await check(true)).toBe(false);
  });
});
