import { act, render } from '@testing-library/react-native';
import { observeColdOverviewForTest } from '../../appEntry/coldOverviewTrace';
import { collectStartupOverviewReceipts } from '../../appEntry/collectStartupOverviewReceipts';
import {
  StartupOverviewViewReceipts,
  useStartupOverviewGroupReceipt,
} from '../../appEntry/StartupOverviewViewReceipts';
import type { OverviewProjectionPublication } from '../../storage/overviewReadContinuity';
import type { SelectedOverviewSnapshot } from './selectedOverviewSnapshot';
import { createStartupOverviewHandoff } from './startupOverviewHandoff';
import { useOverviewDisplayState } from './useOverviewDisplayState';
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
  'trace disabled',
  'writer',
  'other handle',
  'lock',
  'silent lock',
  'replaced',
] as const)(
  'an adopted sqlite snapshot stays bound to its owner and committed writes, not lock notifications (%s)',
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
    const write = jest.fn();
    const nativeReport = jest.fn();
    const diagnostics = NativeModules.OrotProviderDiagnostics;
    const settings = NativeModules.SettingsManager;
    NativeModules.SettingsManager = { settings: {} };
    NativeModules.OrotProviderDiagnostics = { report: nativeReport };
    const stop =
      outcome === 'trace disabled'
        ? undefined
        : observeColdOverviewForTest(write, () => 100);
    const slot = createStartupOverviewHandoff();
    let unmount: (() => Promise<unknown>) | undefined;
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
      const prepared = gate();
      let loan: Awaited<ReturnType<typeof prepareStartupOverviewProjection>>;
      slot.prepare(async (now, warmer) => {
        try {
          loan = await prepareStartupOverviewProjection(
            {
              isCurrentLocalAgentMemoryDatabase: exact =>
                active && exact === owner,
              readIsolatedOverview: read,
            },
            owner,
            now,
            warmer,
          );
          return loan;
        } finally {
          prepared.release();
        }
      });
      const warm = slot.take(controller.signal, () => true, jest.fn());
      expect(warm).toBeDefined();
      expect(
        slot.take(controller.signal, () => true, jest.fn()),
      ).toBeUndefined();
      await prepared.reached;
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
        unlocked = false; // No app protection sample is asked.
        release.release();
        // A protection change with no data change keeps the prepared result.
        await expect(confirming).resolves.toBe(true);
      }
      const adopted = [
        'stable',
        'trace disabled',
        'lock',
        'silent lock',
      ].includes(outcome);
      await expect(loan?.confirm()).resolves.toBe(adopted);

      const activeRead = { current: undefined };
      let paint!: OverviewProjectionPublication<SelectedOverviewSnapshot>;
      function Chart() {
        const chart = useOverviewDisplayState(activeRead, true);
        useStartupOverviewGroupReceipt(
          'ordinary',
          chart.state === 'ready' ? 'ready' : undefined,
          chart.traceAttempt,
        );
        paint = (snapshot, continuity, attempt) =>
          chart.publishChart(snapshot, 0, continuity, attempt);
        return null;
      }
      const collector = collectStartupOverviewReceipts(jest.fn());
      const view = await render(
        <StartupOverviewViewReceipts.Provider value={collector}>
          <Chart />
        </StartupOverviewViewReceipts.Provider>,
      );
      unmount = view.unmount;
      const publish = jest.fn(paint);
      await act(async () => {
        const results = await Promise.all([
          warm?.publish(publish),
          warm?.publish(publish),
        ]);
        expect(results.filter(Boolean)).toHaveLength(adopted ? 1 : 0);
      });
      expect(publish).toHaveBeenCalledTimes(adopted ? 1 : 0);
      const stages = write.mock.calls
        .map(([receipt]) => receipt)
        .filter(receipt => receipt.lane === 'ordinary');
      const accepted = stages.filter(
        receipt =>
          receipt.stage === 'publication' || receipt.stage === 'commit',
      );
      if (adopted && outcome !== 'trace disabled') {
        const startedRead = stages.find(
          receipt => receipt.stage === 'read' && receipt.outcome === 'started',
        );
        expect(startedRead?.attempt).toBeGreaterThan(0);
        expect(
          accepted.map(receipt => [receipt.stage, receipt.attempt]),
        ).toEqual([
          ['publication', startedRead.attempt],
          ['commit', startedRead.attempt],
        ]);
      } else {
        expect(accepted).toEqual([]);
      }
      expect(nativeReport).not.toHaveBeenCalled();
      if (outcome === 'trace disabled') {
        expect(loan?.traceAttempt).toBeUndefined();
        // The adopted snapshot carries only the writer-only continuity.
        expect(publish.mock.calls[0]?.[0]).toBe(loan?.snapshot);
        expect(publish.mock.calls[0]?.[2]).toBeUndefined();
      }
      expect(open).toHaveBeenCalledTimes(1);
    } finally {
      controller.abort();
      slot.dispose();
      await unmount?.();
      stop?.();
      NativeModules.SettingsManager = settings;
      NativeModules.OrotProviderDiagnostics = diagnostics;
      await file.close();
      AppState.currentState = phase;
      NativeModules.ConversationExecutionModule = old;
    }
  },
);
