import { open, type DB } from '@op-engineering/op-sqlite';
import { AppState } from 'react-native';
import type { SqlDatabase } from '@orot/storage';
import { openOpSqliteFileQueue } from '../../../test-support/opSqliteFileQueueFixture';
import { guardedNativeDatabase } from '../../storage/protectedReadEpoch';
import { createSecureOverviewReader } from '../../storage/secureOverviewReader';
import { createScopedOverviewReadRetry } from './useOverviewPendingTabRead';
import { saveOverviewMetricSelection } from './metricSelection';
import {
  readonlyOpen,
  seed,
  seedOverviewChartSamples,
} from './testSupport/overviewReadOnlySnapshotFixture';

jest.mock('@op-engineering/op-sqlite', () => ({
  IOS_LIBRARY_PATH: 'synthetic-only',
  isSQLCipher: () => true,
  open: jest.fn(),
}));

// These Node modules execute only in the host test. Keep their small port
// separate from the mobile project's React Native type environment.
interface LockWorker {
  postMessage(delay: number): void;
  terminate(): Promise<number>;
}
const { Worker } = require('node:worker_threads') as {
  Worker: new (
    code: string,
    options: { eval: true; workerData: string },
  ) => LockWorker;
};
const { once } = require('node:events') as {
  once(worker: LockWorker, name: 'message'): Promise<unknown[]>;
};

const exclusiveWriter = `
  const { parentPort, workerData } = require('node:worker_threads');
  const { DatabaseSync } = require('node:sqlite');
  const sql = new DatabaseSync(workerData);
  sql.exec('BEGIN EXCLUSIVE');
  parentPort.postMessage('locked');
  parentPort.once('message', delay => setTimeout(() => {
    sql.exec('COMMIT');
    sql.close();
    parentPort.postMessage('committed');
  }, delay));
`;

test.each([
  'ordinary short',
  'cold short',
  'cold long',
  'cold persistent',
  'ordinary long',
  'cold retired',
] as const)(
  'the protected chart has one bounded commit wait without granting publish on an old owner (%s)',
  async (mode) => {
    const file = openOpSqliteFileQueue();
    const initialPhase = AppState.currentState;
    AppState.currentState = 'active';
    let worker: LockWorker | undefined;
    try {
      await file.database.execute('PRAGMA journal_mode = DELETE');
      const repo = await seed(file.database);
      await saveOverviewMetricSelection(repo, ['sleep', 'heartRate']);
      await seedOverviewChartSamples(repo);
      let owner: DB | null = guardedNativeDatabase(
        file.database,
      ) as unknown as DB;
      let closed = 0;
      const errors: number[] = [];
      const read = createSecureOverviewReader(
        async () => {},
        () => owner,
        async () => 'synthetic-key',
        'synthetic.sqlite',
      );
      worker = new Worker(exclusiveWriter, {
        eval: true,
        workerData: file.filename,
      });
      await expect(once(worker, 'message')).resolves.toEqual(['locked']);
      const committed = once(worker, 'message');
      const writer = worker;
      jest.mocked(open).mockClear();
      jest.mocked(open).mockImplementation(() => {
        const reader = readonlyOpen(file.filename, () => {});
        return {
          ...reader,
          async transaction(work: Parameters<SqlDatabase['transaction']>[0]) {
            if (mode !== 'cold persistent')
              writer.postMessage(mode.endsWith('long') ? 300 : 35);
            try {
              await reader.transaction(work);
            } catch (error) {
              const code = (error as { errcode?: number }).errcode;
              if (code !== undefined) errors.push(code);
              throw error;
            }
          },
          async closeOwnedPhysical() {
            await reader.close();
            closed++;
            if (mode === 'cold retired') owner = null;
          },
        } as unknown as DB;
      });
      const publish = jest.fn();
      const controller = new AbortController();
      const now = new Date();
      if (mode === 'cold persistent') {
        const fail = jest.fn(() => controller.abort());
        let settle!: () => void;
        let reject!: (reason: unknown) => void;
        const settled = new Promise<void>((resolve, error) => {
          settle = resolve;
          reject = error;
        });
        const retries = createScopedOverviewReadRetry(
          () => !controller.signal.aborted,
          { current: undefined },
          async (attempt) => {
            try {
              const result = await read.readInitial(
                now,
                controller.signal,
                publish,
              );
              expect(result).toBe('discarded');
              retries.discard(attempt);
            } catch (error) {
              reject(error);
            }
          },
          () => {},
          () => {
            fail();
            settle();
          },
        );
        try {
          void (async () => {
            try {
              expect(
                await read.readInitial(now, controller.signal, publish),
              ).toBe('discarded');
              retries.discard(0);
            } catch (error) {
              reject(error);
            }
          })();
          await settled;
        } finally {
          retries.cancel();
        }
        expect(fail).toHaveBeenCalledTimes(1);
        expect(errors).toEqual([5, 5, 5]);
        expect(publish).not.toHaveBeenCalled();
        expect(open).toHaveBeenCalledTimes(3);
        expect(closed).toBe(3);
        writer.postMessage(0);
        await expect(committed).resolves.toEqual(['committed']);
        return;
      }
      const run = (mode.startsWith('ordinary') ? read : read.readInitial)(
        now,
        controller.signal,
        publish,
      );
      if (mode === 'ordinary short' || mode === 'cold short') {
        await expect(run).resolves.toBe('published');
        expect(publish).toHaveBeenCalledTimes(1);
        expect(errors).toEqual([]);
      } else if (mode === 'cold retired') {
        await expect(run).resolves.toBe('discarded');
        expect(publish).not.toHaveBeenCalled();
        expect(errors).toEqual([]);
      } else if (mode === 'cold long') {
        await expect(run).resolves.toBe('discarded');
        expect(errors).toEqual([5]);
        expect(publish).not.toHaveBeenCalled();
      } else {
        await expect(run).rejects.toThrow(
          'Protected Overview read unavailable',
        );
        expect(errors).toContain(5);
        expect(publish).not.toHaveBeenCalled();
      }
      expect(open).toHaveBeenCalledTimes(1);
      expect(closed).toBe(1);
      await expect(committed).resolves.toEqual(['committed']);
    } finally {
      if (worker) await worker.terminate();
      AppState.currentState = initialPhase;
      await file.close();
    }
  },
);
