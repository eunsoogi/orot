import { HealthObservationSchema } from '@orot/domain';
import { AppleFoundationModelsProvider } from '@orot/provider-apple';
import { FakeNativeBridge } from '../../../../../../packages/provider-apple/__tests__/providerTestSupport';
import { createDailyReportService } from '../../../aiFeatures/integration/dailyReportService';
import { apple } from '../../../aiFeatures/integration/testSupport/featureServiceFixtures';
import {
  createRecordRepository,
  runMigrations,
  type SqlDatabase,
} from '@orot/storage';
import { openSqliteTestDatabase } from '../../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { agentMemoryDatabaseFacade } from '../../../storage/agentMemoryDatabaseFacade';
import {
  guardedNativeDatabase,
  independentReadMutation,
} from '../../../storage/protectedReadEpoch';
import { acquireSettledRecentDisplayEpoch } from '../../../storage/protectedReadLease';
import { initializeMemoryOnlyTempStore } from '../../../storage/memoryOnlyTempStore';
import { prepareDailyReportGeneration } from '../dailyReportGenerationPreparation';
import { readDailyReportSnapshot } from '../dailyReportSnapshot';
import { createDailyReportCalendarWindow } from '../dailyReportWindow';

const setup = 'PRAGMA temp_store = MEMORY';
const marker = 'FROM sqlite_temp_master';
async function fixture(onStatement?: (sql: string) => void) {
  const connection = openSqliteTestDatabase(':memory:');
  const { database: db } = connection;
  const statements: string[] = [];
  const faults = { nextReceipt: true, rejectMemorySetup: false };
  const execute: SqlDatabase['execute'] = (sql, bindings) => {
    statements.push(sql);
    if (faults.rejectMemorySetup && sql === setup)
      return Promise.reject(new Error('Synthetic unavailable TEMP setup.'));
    return db.execute(sql, bindings);
  };
  const transaction: SqlDatabase['transaction'] = work =>
    db.transaction(tx =>
      work({
        ...tx,
        execute(sql, bindings) {
          statements.push(sql);
          onStatement?.(sql);
          return tx.execute(sql, bindings);
        },
      }),
    );
  const database = guardedNativeDatabase(
    { execute, transaction },
    undefined,
    async (work, settle) => {
      const receipt = faults.nextReceipt;
      faults.nextReceipt = true;
      try {
        await transaction(work);
        if (receipt) settle('committed');
      } catch (error) {
        if (receipt) settle('rolled_back');
        throw error;
      }
    },
  );
  try {
    const calendar = createDailyReportCalendarWindow({
      localDate: '2035-01-01',
      timeZone: 'UTC',
      requestedAt: '2035-01-01T12:00:00Z',
    });
    if (calendar.status !== 'ready') throw new Error('Invalid fixture.');
    await runMigrations(database);
    const repo = createRecordRepository(database);
    await repo.put(
      'health_observation',
      HealthObservationSchema.parse({
        id: 'observed-point',
        effectiveAt: '2035-01-01T02:00:00Z',
        recordedAt: '2035-01-01T02:00:00Z',
        ingestedAt: '2035-01-01T02:00:00Z',
        provenance: { origin: 'user_reported', sourceRecordIds: [] },
        reviewState: { status: 'unreviewed' },
        observationKind: 'measurement',
        concept: 'heart_rate',
        value: { kind: 'quantity', amount: 72, unit: 'count/min' },
      }),
    );
    const facade = agentMemoryDatabaseFacade(database);
    await prepareDailyReportGeneration(facade);
    return {
      database,
      close: connection.close,
      statements,
      faults,
      facade,
      read: (signal?: AbortSignal) =>
        readDailyReportSnapshot(facade, calendar.context, {}, signal),
    };
  } catch (error) {
    connection.close();
    throw error;
  }
}

test('canonical Daily source snapshots do not retire unrelated owner epochs merely to reaffirm TEMP policy', async () => {
  const f = await fixture();
  try {
    await initializeMemoryOnlyTempStore(f.database);
    const retained = acquireSettledRecentDisplayEpoch(f.facade);
    expect(retained?.current()).toBe(true);
    const prior = independentReadMutation(f.facade);
    expect(prior).toBeDefined();
    f.statements.length = 0;
    const first = await f.read();
    expect(first.values[0]?.record.id).toBe('observed-point');
    expect(independentReadMutation(f.facade)).toBe(prior);
    expect(f.statements.filter(sql => sql.includes(marker))).toHaveLength(1);
    expect(f.statements).not.toContain(setup);
    f.statements.length = 0;
    expect(await f.read()).toStrictEqual(first);
    expect(independentReadMutation(f.facade)).toBe(prior);
    expect(f.statements.filter(sql => sql.includes(marker))).toHaveLength(1);
    expect(f.statements).not.toContain(setup);
    expect(retained?.current()).toBe(true);
    retained?.dispose();
  } finally {
    f.close();
  }
});

test('missing marker and a real TEMP policy change both use the explicit legacy MEMORY setup', async () => {
  const f = await fixture();
  try {
    f.statements.length = 0;
    const old = await f.read();
    expect(f.statements.filter(sql => sql === setup)).toHaveLength(1);
    expect(f.statements.some(sql => sql.includes(marker))).toBe(false);
    await initializeMemoryOnlyTempStore(f.database);
    await f.database.execute('PRAGMA temp_store = FILE');
    f.statements.length = 0;
    expect(await f.read()).toStrictEqual(old);
    expect(f.statements.filter(sql => sql.includes(marker))).toHaveLength(1);
    expect(f.statements.filter(sql => sql === setup)).toHaveLength(1);
    expect((await f.database.execute('PRAGMA temp_store')).rows).toEqual([
      { temp_store: 2 },
    ]);
  } finally {
    f.close();
  }
});

test('retirement during the TEMP proof does not enter the source read or legacy setup', async () => {
  const controller = new AbortController();
  const f = await fixture(sql => {
    if (sql.includes(marker)) controller.abort();
  });
  try {
    await initializeMemoryOnlyTempStore(f.database);
    f.statements.length = 0;
    await expect(f.read(controller.signal)).rejects.toThrow(
      'snapshot cancelled',
    );
    expect(f.statements).toHaveLength(1);
    expect(f.statements[0]).toContain(marker);
    expect(f.statements).not.toContain(setup);
  } finally {
    f.close();
  }
});

test('the prepared snapshot still drives a real Apple provider adapter and saves the same measured fact', async () => {
  const f = await fixture();
  try {
    await initializeMemoryOnlyTempStore(f.database);
    const bridge = new FakeNativeBridge();
    bridge.generated = {
      text: '{"type":"result","value":{"indexes":[0]}}',
      toolCalls: [],
      finishReason: 'complete',
    };
    const provider = new AppleFoundationModelsProvider(bridge);
    // The reported mechanism precedes model work, not stream pacing.
    Object.defineProperty(provider, 'stream', { value: undefined });
    const result = await createDailyReportService({
      database: f.facade,
      now: () => '2035-01-01T12:00:00Z',
      createRunId: () => 'synthetic-first-daily',
      resolveSelected: async () => ({
        status: 'ready',
        selection: { providerId: provider.id, modelId: apple.modelId },
        option: { ...apple, provider },
        provider,
        modelId: apple.modelId,
        recipient: 'on-device',
        remoteProcessing: false,
      }),
      consent: { authorize: async () => 'renewal_required' },
    })({
      timeZone: 'UTC',
      mode: { kind: 'reuse_or_generate' },
      scope: {},
      signal: new AbortController().signal,
    });
    expect(result.status).toBe('completed');
    if (result.status !== 'completed') throw new Error(result.status);
    expect(bridge.generateCount).toBe(1);
    expect(result.report.observations[0]?.text).toContain('72 회/분');
    expect(result.report.observations[0]?.sourceReferences).toEqual([
      { source: 'health_observation', recordId: 'observed-point' },
    ]);
  } finally {
    f.close();
  }
});

test('an unresolved native settlement is not reopened when legacy TEMP setup fails', async () => {
  const f = await fixture();
  try {
    await initializeMemoryOnlyTempStore(f.database);
    await f.database.execute('PRAGMA temp_store = FILE');
    f.faults.nextReceipt = false;
    await expect(f.database.transaction(async () => {})).rejects.toThrow(
      'did not settle',
    );
    expect(independentReadMutation(f.facade)).toBeUndefined();
    f.faults.rejectMemorySetup = true;
    f.statements.length = 0;
    await expect(f.read()).rejects.toThrow('unavailable TEMP setup');
    expect(f.statements).toEqual([setup]);
    expect(independentReadMutation(f.facade)).toBeUndefined();
    expect(acquireSettledRecentDisplayEpoch(f.facade)).toBeUndefined();
  } finally {
    f.close();
  }
});

test('an unacknowledged probe rollback cannot grant fallback or independent read', async () => {
  const f = await fixture();
  try {
    await initializeMemoryOnlyTempStore(f.database);
    await f.database.execute('PRAGMA temp_store = FILE');
    f.faults.nextReceipt = false;
    f.statements.length = 0;
    await expect(f.read()).rejects.toThrow('TEMP proof unavailable');
    expect(f.statements).toHaveLength(1);
    expect(f.statements[0]).toContain(marker);
    expect(f.statements).not.toContain(setup);
    expect(independentReadMutation(f.facade)).toBeUndefined();
  } finally {
    f.close();
  }
});
