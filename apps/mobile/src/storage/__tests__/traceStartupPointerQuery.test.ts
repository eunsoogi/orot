import {
  finishColdOverview,
  observeColdOverviewForTest,
} from '../../appEntry/coldOverviewTrace';
import {
  beginDatabaseTrace,
  databaseTraceActive,
} from '../databaseContentionTrace';
import { agentMemoryDatabaseFacade } from '../agentMemoryDatabaseFacade';
import { guardedNativeDatabase } from '../protectedReadEpoch';
import { openOpSqliteFileQueue } from '../../../test-support/opSqliteFileQueueFixture';
import { startupReadGate } from '../__fixtures__/readDuringStartupWriter';
import { traceStartupPointerQuery } from '../traceStartupPointerQuery';

const signal = () => new AbortController().signal;

test('the default path adds no observer, trace span, or scheduling', async () => {
  const work = Promise.resolve(7);
  expect(
    traceStartupPointerQuery('catalog', signal(), () => {
      expect(databaseTraceActive()).toBe(false);
      expect(beginDatabaseTrace('read')).toBeUndefined();
      return work;
    }),
  ).toBe(work);
  expect(await work).toBe(7);
});

test('counts JS admission and the admitted bridge promise separately without correlating concurrent operations', async () => {
  let now = 100;
  const report = jest.fn();
  const stop = observeColdOverviewForTest(report, () => now);
  try {
    const result = traceStartupPointerQuery('catalog', signal(), () => {
      expect(beginDatabaseTrace('write')).toBeUndefined();
      return Promise.resolve(beginDatabaseTrace('read'));
    });
    expect(beginDatabaseTrace('read')).toBeUndefined();
    const receipt = await result;
    now += 500;
    receipt?.('started');
    traceStartupPointerQuery('session', signal(), () => {
      const other = beginDatabaseTrace('read');
      other?.('started');
      other?.('settled');
      return Promise.resolve();
    });
    now += 3;
    receipt?.('settled');
    expect(report.mock.calls.map(([event]) => event)).toEqual([
      {
        lane: 'savedReports',
        attempt: 1,
        elapsedMs: 0,
        stage: 'pointerCatalogQueue',
        outcome: 'started',
      },
      {
        lane: 'savedReports',
        attempt: 1,
        elapsedMs: 500,
        stage: 'pointerCatalogQueue',
        outcome: 'completed',
      },
      {
        lane: 'savedReports',
        attempt: 2,
        elapsedMs: 500,
        stage: 'pointerCatalogExecute',
        outcome: 'started',
      },
      {
        lane: 'savedReports',
        attempt: 3,
        elapsedMs: 500,
        stage: 'pointerSessionQueue',
        outcome: 'started',
      },
      {
        lane: 'savedReports',
        attempt: 3,
        elapsedMs: 500,
        stage: 'pointerSessionQueue',
        outcome: 'completed',
      },
      {
        lane: 'savedReports',
        attempt: 4,
        elapsedMs: 500,
        stage: 'pointerSessionExecute',
        outcome: 'started',
      },
      {
        lane: 'savedReports',
        attempt: 4,
        elapsedMs: 500,
        stage: 'pointerSessionExecute',
        outcome: 'completed',
      },
      {
        lane: 'savedReports',
        attempt: 2,
        elapsedMs: 503,
        stage: 'pointerCatalogExecute',
        outcome: 'completed',
      },
    ]);
  } finally {
    stop();
  }
});

test('does not claim a missing/delayed trace, keeps errors unchanged and discards retired work', async () => {
  const report = jest.fn();
  const stop = observeColdOverviewForTest(report, () => 1);
  try {
    await traceStartupPointerQuery('catalog', signal(), async () => {
      await Promise.resolve();
      expect(beginDatabaseTrace('read')).toBeUndefined();
    });
    const error = Error('synthetic failure');
    expect(() =>
      traceStartupPointerQuery('catalog', signal(), () => {
        throw error;
      }),
    ).toThrow(error);
    expect(beginDatabaseTrace('read')).toBeUndefined();
    expect(report).not.toHaveBeenCalled();
    const aborted = new AbortController();
    const pending = await traceStartupPointerQuery(
      'session',
      aborted.signal,
      () => Promise.resolve(beginDatabaseTrace('read')),
    );
    aborted.abort();
    pending?.('started');
    pending?.('settled');
    expect(report.mock.calls.map(([event]) => event.outcome)).toEqual([
      'started',
      'discarded',
    ]);

    await expect(
      traceStartupPointerQuery('catalog', signal(), () => {
        const receipt = beginDatabaseTrace('read');
        receipt?.('started');
        receipt?.('failed');
        return Promise.reject(error);
      }),
    ).rejects.toBe(error);
    const last = report.mock.calls.at(-1)?.[0];
    expect(last).toMatchObject({
      stage: 'pointerCatalogExecute',
      outcome: 'failed',
    });
    expect(JSON.stringify(report.mock.calls)).not.toContain(error.message);

    const retiring = await traceStartupPointerQuery('session', signal(), () =>
      Promise.resolve(beginDatabaseTrace('read')),
    );
    finishColdOverview('completed');
    report.mockClear();
    retiring?.('started');
    retiring?.('settled');
    expect(report).not.toHaveBeenCalled();
  } finally {
    stop();
  }
});

test('the canonical facade pairs only the parked read across a real SQLite writer', async () => {
  const fixture = openOpSqliteFileQueue();
  const db = agentMemoryDatabaseFacade(
    guardedNativeDatabase(
      fixture.database,
      undefined,
      async (work, observe) => {
        await fixture.database.transaction(work);
        observe('committed');
      },
    ),
  );
  const entered = startupReadGate();
  const release = startupReadGate();
  const report = jest.fn();
  let time = 0;
  const stop = observeColdOverviewForTest(report, () => time);
  const writer = db.transaction(async tx => {
    await tx.execute('CREATE TABLE synthetic_pointer_trace (n INTEGER)');
    entered.release();
    await release.reached;
  });
  try {
    await Promise.race([entered.reached, writer]);
    const tracked = traceStartupPointerQuery('catalog', signal(), () =>
      db.execute('SELECT 7 AS synthetic'),
    );
    const unrelated = db.execute('SELECT 8 AS unrelated');
    expect(report.mock.calls.map(([event]) => event.outcome)).toEqual([
      'started',
    ]);
    time = 500;
    release.release();
    await expect(tracked).resolves.toMatchObject({ rows: [{ synthetic: 7 }] });
    await expect(unrelated).resolves.toMatchObject({
      rows: [{ unrelated: 8 }],
    });
    expect(
      report.mock.calls.map(([event]) => [
        event.stage,
        event.outcome,
        event.elapsedMs,
      ]),
    ).toEqual([
      ['pointerCatalogQueue', 'started', 0],
      ['pointerCatalogQueue', 'completed', 500],
      ['pointerCatalogExecute', 'started', 500],
      ['pointerCatalogExecute', 'completed', 500],
    ]);
  } finally {
    stop();
    release.release();
    await writer;
    fixture.close();
  }
});
