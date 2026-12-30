import { bindOverviewPointCommitOwner } from '../../routes/overview/overviewPointCommits';
import { agentMemoryDatabaseFacade } from '../agentMemoryDatabaseFacade';
import { installNativeModule } from '../../../test-support/installNativeModule';
import { prepareBorrowedDatabase } from '../../../test-support/withMigratedDatabase';
import { open, type DB } from '@op-engineering/op-sqlite';
import { createRecordRepository } from '@orot/storage';
import { AppState, DeviceEventEmitter } from 'react-native';
import { healthObservation } from '../../../../../packages/storage/__tests__/localQueryTestSupport';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import {
  join,
  mkdtempSync,
  rmSync,
  tmpdir,
} from '../../../../../packages/storage/__tests__/sourceEvidenceTestSupport';
import { ensureHealthContextGeneration } from '../../healthEvidence/healthContext/generation';
import { guardedNativeDatabase } from '../protectedReadEpoch';
import { createSecureOverviewReader } from '../secureOverviewReader';

const firstEpoch = '11111111-1111-1111-1111-111111111111';
const secondEpoch = '22222222-2222-2222-2222-222222222222';
export const first = Date.parse('2026-11-29T10:00:00.000Z');
export const nextPoint = Date.parse('2026-11-29T10:05:00.000Z');

export async function fixture() {
  const path = mkdtempSync(join(tmpdir(), 'overview-refocus'));
  const file = join(path, 'synthetic.sqlite');
  const writer = openSqliteTestDatabase(file);
  await writer.database.execute('PRAGMA journal_mode = WAL');
  const db = guardedNativeDatabase(writer.database);
  await prepareBorrowedDatabase(db);
  await db.transaction(ensureHealthContextGeneration);
  const repository = createRecordRepository(db);
  for (const [id, effective] of [
    ['now', '2026-11-29T09:00:00.000Z'],
    ['future', '2026-11-29T10:05:00.000Z'],
  ] as const) {
    await repository.put('health_observation', {
      ...healthObservation(id, 'heart_rate', effective),
      ingestedAt: '2026-11-29T10:15:00.000Z',
    });
  }
  const queries: string[] = [];
  let heldChart: Promise<void> | undefined;
  let heldSleep: { started: () => void; wait: Promise<void> } | undefined;
  let failSteps = false;

  jest.mocked(open).mockImplementation(() => {
    const reader = openSqliteTestDatabase(file, 'deferred');
    const handle = reader.database;
    return {
      ...handle,
      async transaction(work: Parameters<typeof handle.transaction>[0]) {
        await handle.transaction(tx =>
          work({
            ...tx,
            async execute(sql, arguments_) {
              queries.push(sql);
              if (sql.includes('quantity_sources')) await heldChart;
              else if (sql.includes('ranked_sleep') && heldSleep) {
                heldSleep.started();
                await heldSleep.wait;
              }
              if (failSteps && sql.includes('prior_overlap AS MATERIALIZED'))
                throw new Error('Synthetic Steps projection failure');
              return tx.execute(sql, arguments_);
            },
          }),
        );
      },
      close: reader.close,
      closeOwnedPhysical: async () => reader.close(),
    } as unknown as DB;
  });

  const oldAppState = AppState.currentState;
  AppState.currentState = 'active';
  let available = true;
  let epoch = firstEpoch;
  let pendingGeneration: Promise<void> | undefined;
  const restoreExecution = installNativeModule('ConversationExecutionModule', {
    addListener() {},
    removeListeners() {},
    protectedDataAvailable: async () => available,
    encounterProtectedDataGeneration: async () => {
      await pendingGeneration;
      return epoch;
    },
  });
  let owner: DB | null = db as unknown as DB;
  bindOverviewPointCommitOwner(
    repository,
    agentMemoryDatabaseFacade(db),
    () => owner === db,
  );
  return {
    queries,
    setStepsFailure(next: boolean) {
      failSteps = next;
    },
    database: db,
    holdChart() {
      let release!: () => void;
      heldChart = new Promise<void>(done => {
        release = done;
      });
      return () => {
        heldChart = undefined;
        release();
      };
    },
    repository,
    read: createSecureOverviewReader(
      async () => {},
      () => owner,
      async () => 'synthetic-key',
      'synthetic.db',
    ),
    holdSleep() {
      const entered = Promise.withResolvers<void>();
      const hold = Promise.withResolvers<void>();
      heldSleep = { started: entered.resolve, wait: hold.promise };
      return {
        started: entered.promise,
        release() {
          heldSleep = undefined;
          hold.resolve();
        },
      };
    },
    holdGeneration() {
      let release!: () => void;
      pendingGeneration = new Promise<void>(resolve => {
        release = resolve;
      });
      return () => {
        pendingGeneration = undefined;
        release();
      };
    },
    setProtection(next: boolean) {
      available = next;
      DeviceEventEmitter.emit('ConversationExecutionChanged', {
        kind: 'protectedData',
        available: next,
      });
    },
    lockABA() {
      epoch = secondEpoch;
    },
    retire() {
      owner = null;
    },
    close() {
      restoreExecution();
      AppState.currentState = oldAppState;
      writer.close();
      rmSync(path, { recursive: true, force: true });
    },
  };
}
