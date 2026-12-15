import {
  acquireIndependentReadEpoch,
  guardedNativeDatabase,
} from '../../storage/protectedReadEpoch';
import { runMigrations } from '@orot/storage';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { openOpSqliteFileQueue } from '../../../test-support/opSqliteFileQueueFixture';
import { readIndependentOverviewSnapshot } from './independentOverviewSnapshot';
import { loadOverviewMetrics } from './metricLoader';
import {
  gate,
  now,
  project,
  readonlyOpen,
  seed,
} from './testSupport/overviewReadOnlySnapshotFixture';

test.each(['delete', 'wal'])(
  'committed prefs and chart publish before an active Chat lease settles (%s)',
  async mode => {
    const f = openOpSqliteFileQueue();
    const wait = gate();
    const held = gate();
    const guardedWriter = guardedNativeDatabase(f.database);
    let writer: Promise<void> | undefined;
    let baseline: Promise<unknown> | undefined;
    try {
      const settings = await f.database.execute(`PRAGMA journal_mode=${mode}`);
      expect(settings.rows[0]?.journal_mode).toBe(mode);
      await seed(f.database);
      const chart = await loadOverviewMetrics(f.database, now);
      expect(chart.metrics.heartRate).toBeDefined();
      writer = guardedWriter.transaction(async tx => {
        await tx.execute('SELECT mutations FROM health_context_generation');
        held.release();
        await wait.reached;
      });
      await held.reached;
      let completed = false;
      baseline = loadOverviewMetrics(f.database, now).then(() => {
        completed = true;
      });
      const close = jest.fn();
      const epoch = acquireIndependentReadEpoch(guardedWriter);
      expect(epoch?.current()).toBe(true);
      const publish = jest.fn(() => expect(close).toHaveBeenCalledTimes(1));
      await expect(
        readIndependentOverviewSnapshot(
          () => readonlyOpen(f.filename, close),
          () => epoch?.current() === true,
          async () => true,
          project,
          publish,
        ),
      ).resolves.toBe('published');
      epoch?.dispose();
      expect(completed).toBe(false);
      expect(publish).toHaveBeenCalledWith({
        chart,
        selection: ['sleep', 'heartRate'],
      });
    } finally {
      wait.release();
      await Promise.allSettled([writer, baseline]);
      await f.close();
    }
  },
);

// A commit by another connection during the read transaction no longer
// discards the snapshot (no data_version recheck); At a Glance rereads on its
// committed source-deletion invalidator. Owner loss and refused protection
// still discard.
test('a concurrent commit publishes the snapshot; owner loss and refused protection cannot publish', async () => {
  const f = openOpSqliteFileQueue();
  try {
    await f.database.execute('PRAGMA journal_mode=WAL');
    const records = await seed(f.database);
    const publish = jest.fn();
    const close = jest.fn();
    await expect(
      readIndependentOverviewSnapshot(
        () => readonlyOpen(f.filename, close),
        () => true,
        async () => true,
        async tx => {
          const candidate = await project(tx);
          await records.delete('health_observation', 'sample');
          return candidate;
        },
        publish,
      ),
    ).resolves.toBe('published');
    expect(publish).toHaveBeenCalledTimes(1);
    publish.mockClear();
    let current = true;
    await expect(
      readIndependentOverviewSnapshot(
        () =>
          readonlyOpen(f.filename, () => {
            current = false;
            close();
          }),
        () => current,
        async () => true,
        project,
        publish,
      ),
    ).resolves.toBe('discarded');
    await expect(
      readIndependentOverviewSnapshot(
        () => readonlyOpen(f.filename, close),
        () => true,
        async () => false,
        project,
        publish,
      ),
    ).resolves.toBe('discarded');
    expect(close).toHaveBeenCalledTimes(3);
    expect(publish).not.toHaveBeenCalled();
  } finally {
    await f.close();
  }
});

test('a missing readiness singleton falls back without setup or projection on the read-only connection', async () => {
  const f = openOpSqliteFileQueue();
  try {
    await runMigrations(f.database);
    const projectIfReady = jest.fn();
    const close = jest.fn();
    const publish = jest.fn();
    await expect(
      readIndependentOverviewSnapshot(
        () => readonlyOpen(f.filename, close),
        () => true,
        async () => true,
        projectIfReady,
        publish,
      ),
    ).resolves.toBe('unavailable');
    expect(projectIfReady).not.toHaveBeenCalled();
    expect(publish).not.toHaveBeenCalled();
    expect(close).toHaveBeenCalledTimes(1);
  } finally {
    await f.close();
  }
});

test.each([true, false])(
  'reports a real short schema lock only as scoped startup contention (%s)',
  async initial => {
    const uri = `file:overview-startup-lock-${initial}?mode=memory&cache=shared`;
    const writer = openSqliteTestDatabase(uri);
    let held = false;
    const open = () => {
      const reader = openSqliteTestDatabase(uri, 'deferred');
      return { ...reader.database, close: reader.close };
    };
    const publish = jest.fn();
    const read = () =>
      readIndependentOverviewSnapshot(
        open,
        () => true,
        async () => true,
        async tx =>
          (await tx.execute('SELECT count FROM synthetic_chart')).rows[0]
            ?.count,
        publish,
        undefined,
        initial,
      );
    try {
      await writer.database.execute(
        'CREATE TABLE health_context_generation (singleton INTEGER)',
      );
      await writer.database.execute(
        'INSERT INTO health_context_generation VALUES (1)',
      );
      await writer.database.execute(
        'CREATE TABLE synthetic_chart (count INTEGER)',
      );
      await writer.database.execute('INSERT INTO synthetic_chart VALUES (65)');
      await writer.database.execute('BEGIN EXCLUSIVE');
      held = true;
      await writer.database.execute('UPDATE synthetic_chart SET count = 66');
      await expect(read()).resolves.toBe(initial ? 'discarded' : 'unavailable');
      expect(publish).not.toHaveBeenCalled();
      await writer.database.execute('COMMIT');
      held = false;
      await expect(read()).resolves.toBe('published');
      expect(publish).toHaveBeenCalledTimes(1);
      expect(publish).toHaveBeenCalledWith(66);
    } finally {
      if (held) await writer.database.execute('ROLLBACK');
      writer.close();
    }
  },
);
