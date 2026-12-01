import { createRecordRepository } from '@orot/storage';
import { open, type DB } from '@op-engineering/op-sqlite';
import { AppState, DeviceEventEmitter, NativeModules } from 'react-native';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { openOpSqliteFileQueue } from '../../../test-support/opSqliteFileQueueFixture';
import { completeCanonicalLocalStorageSetup } from '../../storage/canonicalLocalStorageSetup';
import { guardedNativeDatabase } from '../../storage/protectedReadEpoch';
import { createSecureOverviewReader } from '../../storage/secureOverviewReader';
import { prepareStartupOverviewProjection } from '../../storage/startupOverviewProjection';
import {
  gate,
  readonlyOpen,
  seed,
} from './testSupport/overviewReadOnlySnapshotFixture';

jest.mock('@op-engineering/op-sqlite', () => ({
  IOS_LIBRARY_PATH: 'synthetic-only',
  isSQLCipher: () => true,
  open: jest.fn(),
}));

test.each([
  'stable',
  'writer',
  'other handle',
  'lock',
  'silent lock',
  'replaced',
] as const)(
  'an adopted sqlite snapshot stays bound to original protection, write and selection proof (%s)',
  async outcome => {
    const old = NativeModules.ConversationExecutionModule;
    const phase = AppState.currentState;
    AppState.currentState = 'active';
    let unlocked = true;
    NativeModules.ConversationExecutionModule = {
      addListener: jest.fn(),
      removeListeners: jest.fn(),
      protectedDataAvailable: jest.fn(async () => unlocked),
    };
    const file = openOpSqliteFileQueue();
    const controller = new AbortController();
    let active = true;
    try {
      await seed(file.database);
      const owner = guardedNativeDatabase(file.database) as unknown as DB;
      await completeCanonicalLocalStorageSetup(
        owner,
        createRecordRepository(owner),
        () => active,
      );
      const close = jest.fn();
      jest
        .mocked(open)
        .mockClear()
        .mockImplementation(() => {
          const reader = readonlyOpen(file.filename, close);
          return {
            ...reader,
            closeOwnedPhysical: reader.close,
          } as unknown as DB;
        });
      const read = createSecureOverviewReader(
        async () => {},
        () => (active ? owner : null),
        async () => 'synthetic-key',
        'synthetic.sqlite',
      );
      const loan = await prepareStartupOverviewProjection(
        {
          isCurrentLocalAgentMemoryDatabase: exact => active && exact === owner,
          readIsolatedOverview: read,
        },
        owner,
        new Date('2026-01-15T12:00:00Z'),
        controller,
      );
      expect(loan?.snapshot.selection).toEqual(['sleep', 'heartRate']);
      expect(open).toHaveBeenCalledTimes(1);
      expect(close).toHaveBeenCalledTimes(1);
      if (outcome === 'writer')
        await owner.execute('CREATE TABLE nearby_sql_write (id INTEGER)');
      if (outcome === 'other handle') {
        const outside = openSqliteTestDatabase(file.filename);
        try {
          await outside.database.execute(
            'CREATE TABLE outside_sql_write (id INTEGER)',
          );
        } finally {
          outside.close();
        }
      }
      if (outcome === 'lock') {
        DeviceEventEmitter.emit('ConversationExecutionChanged', {
          kind: 'protectedData',
          available: false,
        });
        DeviceEventEmitter.emit('ConversationExecutionChanged', {
          kind: 'protectedData',
          available: true,
        });
      }
      if (outcome === 'replaced') active = false;
      if (outcome === 'silent lock') {
        const entered = gate();
        const release = gate();
        file.delayWorker(async query => {
          if (query !== 'SELECT data_version FROM pragma_data_version') return;
          entered.release();
          await release.reached;
        });
        const confirming = loan!.confirm();
        await entered.reached;
        unlocked = false; // Deliberately no event before the final native proof.
        release.release();
        await expect(confirming).resolves.toBe(false);
      }
      await expect(loan?.confirm()).resolves.toBe(outcome === 'stable');
      expect(open).toHaveBeenCalledTimes(1);
    } finally {
      controller.abort();
      await file.close();
      AppState.currentState = phase;
      NativeModules.ConversationExecutionModule = old;
    }
  },
);
