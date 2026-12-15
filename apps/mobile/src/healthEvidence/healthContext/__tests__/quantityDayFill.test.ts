import { AppState } from 'react-native';
import { runMigrations, type SqlDatabase } from '@orot/storage';
import {
  join,
  mkdtempSync,
  rmSync,
  tmpdir,
} from '../../../../../../packages/storage/__tests__/sourceEvidenceTestSupport';
import { openSqliteTestDatabase } from '../../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { notifyExplicitHealthDataRefresh } from '../../../healthkit/explicitHealthDataRefresh';
import { notifyLocalDataCleared } from '../../../storage/localDataClearEvents';
import { agentMemoryDatabaseFacade } from '../../../storage/agentMemoryDatabaseFacade';
import { initializeMemoryOnlyTempStore } from '../../../storage/memoryOnlyTempStore';
import {
  guardedNativeDatabase,
  independentReadMutation,
} from '../../../storage/protectedReadEpoch';
import { provePreinstalledHealthGeneration } from '../preinstalledHealthGeneration';
import { createHealthContextReader } from '../reader';
import {
  fillHealthQuantityDayTotals,
  HEALTH_QUANTITY_FILL_BATCH_DAYS,
} from '../quantityDayFill';
import { observeHealthQuantityDayFill } from '../quantityDayFillStartup';
import {
  expectRawParity,
  fillOptions,
  quantityFixture,
  window,
} from '../testSupport/quantityDayFixture';

async function interruptFirstFill(path: string) {
  const f = await quantityFixture(false, path);
  try {
    expect(await provePreinstalledHealthGeneration(f.database)).toBe(false);
    const first = await createHealthContextReader(f.database)(window, [
      'measurements',
    ]);
    expect(await provePreinstalledHealthGeneration(f.database)).toBe(true);
    expect(await f.count('health_quantity_days')).toBe(0);
    await expectRawParity(f.database);
    let active = true;
    const paused = await fillHealthQuantityDayTotals(f.database, {
      ...fillOptions,
      active: () => active,
      yieldBetweenBatches: async () => {
        active = false;
      },
    });
    expect(paused).toEqual({
      storedDays: HEALTH_QUANTITY_FILL_BATCH_DAYS,
      batches: 1,
    });
    await expectRawParity(f.database);
    return first;
  } finally {
    f.close();
  }
}

test('an existing import reads immediately and resumes only missing days on a new connection', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'health-quantity-reopen-'));
  try {
    const path = join(dir, 'synthetic.sqlite');
    const first = await interruptFirstFill(path);
    const { database, close } = openSqliteTestDatabase(path);
    try {
      await runMigrations(database);
      expect(await provePreinstalledHealthGeneration(database)).toBe(true);
      await expectRawParity(database);
      const fill = () => fillHealthQuantityDayTotals(database, fillOptions);
      expect(await fill()).toEqual({
        storedDays: 19 - HEALTH_QUANTITY_FILL_BATCH_DAYS,
        batches: 1,
      });
      expect(await fill()).toEqual({ storedDays: 0, batches: 0 });
      const resumed = await createHealthContextReader(database)(window, [
        'measurements',
      ]);
      expect(JSON.stringify(resumed)).toBe(JSON.stringify(first));
      await database.execute(
        'DROP TRIGGER health_quantity_days_observation_delete',
      );
      expect(await provePreinstalledHealthGeneration(database)).toBe(false);
    } finally {
      close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a protected owner proves memory-only sorting per batch and a finished fill stays read-only', async () => {
  const f = await quantityFixture();
  try {
    const owner = guardedNativeDatabase(f.database);
    const db = agentMemoryDatabaseFacade(owner);
    await initializeMemoryOnlyTempStore(owner);
    await expect(
      fillHealthQuantityDayTotals(db, {
        ...fillOptions,
        yieldBetweenBatches: async () => {
          await owner.execute('PRAGMA temp_store = FILE');
        },
      }),
    ).rejects.toThrow('TEMP policy changed');
    expect(await f.count('health_quantity_days')).toBe(
      HEALTH_QUANTITY_FILL_BATCH_DAYS,
    );
    const resumed = await fillHealthQuantityDayTotals(db, fillOptions);
    expect(resumed.storedDays).toBe(19 - HEALTH_QUANTITY_FILL_BATCH_DAYS);
    const prior = independentReadMutation(db);
    expect(prior).toBeDefined();
    expect(await fillHealthQuantityDayTotals(db, fillOptions)).toEqual({
      storedDays: 0,
      batches: 0,
    });
    expect(independentReadMutation(db)).toBe(prior);
    await expectRawParity(db);
  } finally {
    f.close();
  }
});

test('failed batch never publishes its markers or values and can be replayed', async () => {
  const f = await quantityFixture();
  try {
    await f.database
      .execute(`CREATE TRIGGER interrupt_fill BEFORE UPDATE ON health_quantity_days
      BEGIN SELECT RAISE(ABORT, 'interrupted'); END`);
    await expect(f.fill()).rejects.toThrow('interrupted');
    expect(
      await f.count(
        "sqlite_master WHERE type = 'trigger' AND name = 'health_quantity_days_observation_insert'",
      ),
    ).toBe(0);
    expect(await f.count('health_quantity_days')).toBe(0);
    expect(await f.count('health_quantity_day_totals')).toBe(0);
    await expectRawParity(f.database);
    await f.database.execute('DROP TRIGGER interrupt_fill');
    expect((await f.fill()).storedDays).toBe(19);
    await expectRawParity(f.database);
  } finally {
    f.close();
  }
});

test('a real queued transaction reads between the first and second write batches', async () => {
  const f = await quantityFixture();
  try {
    const events: string[] = [];
    let reading: Promise<void> | undefined;
    const observed: SqlDatabase = {
      ...f.database,
      transaction: work =>
        f.database.transaction(tx =>
          work({
            ...tx,
            async execute(sql, params) {
              if (sql.startsWith('INSERT INTO health_quantity_day_totals')) {
                events.push('fill');
                reading ??= f.database.transaction(async reader => {
                  events.push('read');
                  const result = await reader.execute(
                    'SELECT count(*) AS n FROM health_quantity_days',
                  );
                  expect(result.rows[0]!.n).toBe(
                    HEALTH_QUANTITY_FILL_BATCH_DAYS,
                  );
                  await expectRawParity(reader);
                });
              }
              return tx.execute(sql, params);
            },
          }),
        ),
    };
    await fillHealthQuantityDayTotals(observed, fillOptions);
    await reading;
    expect(events).toEqual(['fill', 'read', 'fill']);
  } finally {
    f.close();
  }
});

test('startup fills without a tool call, retries a committed refresh and retires on clear or disposal', async () => {
  const prior = AppState.currentState;
  AppState.currentState = 'active';
  const runs: (() => boolean)[] = [];
  let release = () => {};
  const waiting = new Promise<void>(resolve => {
    release = resolve;
  });
  const stop = observeHealthQuantityDayFill(async active => {
    runs.push(active);
    await waiting;
  });
  try {
    expect(runs).toHaveLength(1);
    notifyExplicitHealthDataRefresh();
    expect(runs).toHaveLength(1);
    release();
    await new Promise<void>(resolve => setImmediate(resolve));
    expect(runs).toHaveLength(2);
    expect(runs[1]!()).toBe(true);
    notifyLocalDataCleared();
    expect(runs[1]!()).toBe(false);
    stop();
    notifyExplicitHealthDataRefresh();
    expect(runs).toHaveLength(2);
  } finally {
    release();
    stop();
    AppState.currentState = prior;
  }
});
