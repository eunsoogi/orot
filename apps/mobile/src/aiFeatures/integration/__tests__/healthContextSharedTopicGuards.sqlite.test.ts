import {
  createHealthContextReader,
  HealthContextChangedError,
} from '../../../healthEvidence/healthContext/reader';
import { healthContextTopicReader } from '../../../healthEvidence/healthContext/topicReader';
import { beginHealthContextReadOperation } from '../../../healthEvidence/healthContext/healthContextReadOperation';
import { HEALTH_CONTEXT_TOPICS } from '../../../healthEvidence/healthContext/types';
import * as calendarWindow from '../../../healthEvidence/healthContext/window';
import { createHealthContextTool } from '../../../conversationTools/healthContextTool';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import {
  call,
  fixture,
  quantityStatement,
  request,
  window,
} from '../testSupport/healthContextSharedTopicFixture';

test('one default call uses one transaction, one quantity pass and one calendar', async () => {
  const f = await fixture();
  const calendar = jest.spyOn(calendarWindow, 'healthContextDays');
  try {
    // Use default input to avoid counting the separate explicit-window validator.
    const input = { input: {} };
    await call(f.database, {}, { shared: false, request: input });
    const before = { ...f.counts, calendars: calendar.mock.calls.length };
    f.reset();
    calendar.mockClear();
    const after = await call(f.database, {}, { shared: true, request: input });
    expect({ ...f.counts, calendars: calendar.mock.calls.length }).toEqual({
      transactions: 1,
      quantityStatements: 1,
      calendars: 1,
      statements: expect.any(Number),
    });
    expect(before).toEqual({
      transactions: 5,
      quantityStatements: 2,
      calendars: 5,
      statements: expect.any(Number),
    });
    expect(f.counts.statements).toBeLessThan(before.statements);
    // The Conversation re-reads of the same turn were served from the cache,
    // and later single-topic re-reads still are.
    f.reset();
    for (const topic of HEALTH_CONTEXT_TOPICS)
      await after.read(window, [topic]);
    expect(f.counts).toMatchObject({ transactions: 0, quantityStatements: 0 });
  } finally {
    calendar.mockRestore();
    f.close();
  }
});

test('a scoped Conversation operation keeps the shared read and its per-topic reuse', async () => {
  const f = await fixture();
  try {
    const base = createHealthContextReader(f.database);
    const operation = beginHealthContextReadOperation(base)!;
    expect(healthContextTopicReader(operation.read)).toBeDefined();
    const tool = createHealthContextTool(
      operation.read,
      new LocalEvidenceReferenceRegistry(),
      'rag',
      true,
    );
    f.reset();
    const shared = JSON.stringify(await tool.search(request({})));
    expect(f.counts).toMatchObject({ transactions: 1, quantityStatements: 1 });
    f.reset();
    for (const topic of HEALTH_CONTEXT_TOPICS)
      await operation.read(window, [topic]);
    expect(f.counts.transactions).toBe(0);
    operation.dispose();
    expect(shared).toBe(
      JSON.stringify(
        JSON.parse((await call(f.database, {}, { shared: false })).json).result,
      ),
    );
  } finally {
    f.close();
  }
});

test('a change during the read or a failing topic publishes nothing, as on main', async () => {
  const f = await fixture();
  try {
    const outcome = async (shared: boolean) => {
      try {
        await call(f.database, {}, { shared });
        return 'resolved';
      } catch (error) {
        return `${(error as Error).constructor.name}: ${(error as Error).message}`;
      }
    };
    // A same-connection write while the quantities are aggregated.
    f.intercept(async (sql, tx) => {
      if (sql.includes(quantityStatement))
        await tx.execute(
          'UPDATE health_context_generation SET mutations = mutations + 1 WHERE singleton = 1',
        );
    });
    expect(await outcome(true)).toBe(
      `${HealthContextChangedError.name}: Health context changed during aggregation.`,
    );
    expect(await outcome(false)).toBe(await outcome(true));
    // One topic's statement fails.
    f.intercept(async sql => {
      if (sql.includes('HKCategoryTypeIdentifierSleepAnalysis'))
        throw new Error('synthetic sleep failure');
    });
    expect(await outcome(true)).toBe('Error: synthetic sleep failure');
    expect(await outcome(false)).toBe(await outcome(true));
    f.intercept(undefined);
    // Nothing from the failed reads was published.
    const read = createHealthContextReader(f.database);
    const tool = createHealthContextTool(
      read,
      new LocalEvidenceReferenceRegistry(),
      'rag',
      true,
    );
    f.intercept(async sql => {
      if (sql.includes('HKCategoryTypeIdentifierSleepAnalysis'))
        throw new Error('synthetic sleep failure');
    });
    await expect(tool.search(request({}))).rejects.toThrow(
      'synthetic sleep failure',
    );
    f.intercept(undefined);
    f.reset();
    await read(window, ['measurements']);
    expect(f.counts.transactions).toBe(1);
    // Cancellation before the read.
    const controller = new AbortController();
    controller.abort();
    await expect(
      call(
        f.database,
        {},
        { shared: true, request: { signal: controller.signal } },
      ),
    ).rejects.toThrow('Invalid or cancelled health context request.');
  } finally {
    f.close();
  }
});

test('a deletion while a partial cache hit is queued invalidates the whole read', async () => {
  const f = await fixture();
  try {
    let remove = false;
    const read = createHealthContextReader({
      execute: f.database.execute,
      async transaction(run) {
        if (remove) {
          remove = false;
          await f.database.execute('DELETE FROM health_observations');
        }
        await f.database.transaction(run);
      },
    });
    const first = await read(window, ['measurements']);
    expect(first.quantities.length).toBeGreaterThan(0);
    const together = healthContextTopicReader(read)!;
    remove = true;
    await expect(together(window, ['measurements', 'sleep'])).rejects.toThrow(
      HealthContextChangedError,
    );
    f.reset();
    const [measurements, sleep] = await together(window, [
      'measurements',
      'sleep',
    ]);
    expect(measurements!.quantities).toEqual([]);
    expect(sleep!.sleep).toEqual([]);
    expect(f.counts.transactions).toBe(1);
  } finally {
    f.close();
  }
});

test('a partial hit still keeps all five topics available in the bounded cache', async () => {
  const f = await fixture();
  try {
    const read = createHealthContextReader(f.database);
    // The oldest entry is a hit, followed by four unrelated keys.
    await read(window, ['medications']);
    for (const day of [7, 8, 9, 10])
      await read(
        {
          ...window,
          toExclusive: new Date(Date.UTC(2026, 9, day)).toISOString(),
        },
        ['sleep'],
      );
    const shared = await healthContextTopicReader(read)!(
      window,
      HEALTH_CONTEXT_TOPICS,
    );
    f.reset();
    for (const [index, topic] of HEALTH_CONTEXT_TOPICS.entries())
      expect(await read(window, [topic])).toBe(shared[index]);
    expect(f.counts.transactions).toBe(0);
  } finally {
    f.close();
  }
});

test.each(['rollback', 'deletion', 'cancel'] as const)(
  'a failed transaction never publishes shared reports at commit (%s)',
  async mode => {
    const f = await fixture();
    try {
      const controller = new AbortController();
      let armed = true;
      const read = createHealthContextReader({
        execute: f.database.execute,
        async transaction(run) {
          await f.database.transaction(async tx => {
            await run(tx);
            if (armed && mode === 'rollback') throw new Error('rollback');
          });
          if (armed && mode === 'deletion')
            await f.database.execute('DELETE FROM health_observations');
          if (armed && mode === 'cancel') controller.abort();
        },
      });
      const together = healthContextTopicReader(read)!;
      await expect(
        together(window, HEALTH_CONTEXT_TOPICS, controller.signal),
      ).rejects.toThrow(
        mode === 'deletion' ? 'changed before publication' : mode,
      );
      armed = false;
      f.reset();
      const reports = await together(window, HEALTH_CONTEXT_TOPICS);
      expect(f.counts).toMatchObject({
        transactions: 1,
        quantityStatements: 1,
      });
      if (mode === 'deletion') expect(reports[1]!.quantities).toEqual([]);
      else expect(reports[1]!.quantities.length).toBeGreaterThan(0);
    } finally {
      f.close();
    }
  },
);
