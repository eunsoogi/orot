import '../../../test-support/mocks/conversationExecution';
import { prepareBorrowedDatabase } from '../../../test-support/withMigratedDatabase';
import { act, render, screen, waitFor } from '@testing-library/react-native';
import { AppState } from 'react-native';
import { createDailyReportIdentity } from '@orot/domain';
import { createRecordRepository } from '@orot/storage';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { createDailyReportRequests } from '../../aiFeatures/integration/dailyReportRequests';
import * as today from '../../aiFeatures/integration/dailyReportTodayIdentity';
import { conversationExecutionNative } from '../../ragConversation/conversationExecutionNative';
import { createConversationSessions } from '../../ragConversation/conversationSessions';
import { agentMemoryDatabaseFacade } from '../../storage/agentMemoryDatabaseFacade';
import { completeCanonicalLocalStorageSetup } from '../../storage/canonicalLocalStorageSetup';
import { protectedSqlRead } from '../../storage/guardedMutationBoundary';
import { createDailyReportStorage } from '../../storage/dailyReportStorage';
import {
  acquireIndependentReadEpoch,
  guardedNativeDatabase,
} from '../../storage/protectedReadEpoch';
import {
  useOverviewDailyReportArtifact,
  type OverviewDailyReportOwner,
} from './useOverviewDailyReportArtifact';

function Mounted(props: OverviewDailyReportOwner) {
  return useOverviewDailyReportArtifact(props) ?? null;
}

test('an empty Daily widget reuses exact canonical generation without retiring the next chart epoch', async () => {
  const fixture = openSqliteTestDatabase(':memory:');
  const stock = fixture.database;
  let release!: () => void;
  const held = new Promise<void>(resolve => {
    release = resolve;
  });
  let began!: () => void;
  const writerEntered = new Promise<void>(resolve => {
    began = resolve;
  });
  let enteredLookup = false;
  const stages: Array<{ first: boolean; retired: boolean }> = [];
  const owner = guardedNativeDatabase(
    {
      execute: async (
        ...[query, bindings]: Parameters<typeof stock.execute>
      ) => {
        if (query === 'UPDATE fixture_hold SET value = value') {
          began();
          await held;
        }
        return stock.execute(query, bindings);
      },
      transaction: stock.transaction,
    },
    undefined,
    async (operation, settle) => {
      const chart = enteredLookup
        ? acquireIndependentReadEpoch(owner)
        : undefined;
      let mutationSeen = false;
      try {
        await stock.transaction(tx =>
          operation({
            ...tx,
            execute(query, args) {
              if (
                enteredLookup &&
                /^CREATE TABLE IF NOT EXISTS health_context_generation/.test(
                  query,
                )
              )
                stages.push({
                  first: !mutationSeen,
                  retired: chart?.current() === false,
                });
              if (!protectedSqlRead(query)) mutationSeen = true;
              return tx.execute(query, args);
            },
          }),
        );
        settle('committed');
      } finally {
        chart?.dispose();
      }
    },
  );
  const identity = createDailyReportIdentity('2035-01-01', 'UTC');
  const clock = jest.spyOn(today, 'todayIdentity').mockReturnValue(identity);
  const priorPhase = AppState.currentState;
  AppState.currentState = 'active';
  jest.mocked(conversationExecutionNative).mockReturnValue({
    bridgeAvailable: true,
    currentPhase: () => 'active',
    protectedDataAvailable: async () => true,
    begin: async () => true,
    isActive: async () => true,
    end: jest.fn(),
    subscribe: () => () => undefined,
  });
  const store = createConversationSessions();
  try {
    await prepareBorrowedDatabase(owner);
    await completeCanonicalLocalStorageSetup(
      owner,
      createRecordRepository(owner),
      () => true,
    );
    await owner.execute('CREATE TABLE fixture_hold(value INT)');
    await owner.execute('INSERT INTO fixture_hold VALUES(1)');
    await owner.execute(
      'UPDATE health_context_generation SET mutations=7,deletions=3 WHERE singleton=1',
    );
    const canonical = agentMemoryDatabaseFacade(owner);
    const daily = createDailyReportStorage(canonical);
    const lookup = jest.fn((...args: Parameters<typeof daily.lookup>) => {
      enteredLookup = true;
      expect(acquireIndependentReadEpoch(owner)).toBeUndefined();
      return daily.lookup(...args);
    });
    const requests = createDailyReportRequests({
      currentIdentity: () => identity,
      lookup,
      run: jest.fn(),
    });
    const olderWrite = owner.execute('UPDATE fixture_hold SET value = value');
    await writerEntered;
    const view = await render(
      <Mounted
        active
        store={store}
        services={{
          dailyReport: {
            ...requests,
            preview: jest.fn(),
            pendingRecovery: jest.fn(),
            resumeRecovery: jest.fn(),
          },
          dailyReportSources: jest.fn(),
          sendRagMessage: jest.fn(),
        }}
      />,
    );
    try {
      await waitFor(() =>
        expect(lookup).toHaveBeenCalledWith(
          identity,
          expect.any(AbortSignal),
          'overview-presentation',
        ),
      );
      await act(async () => {
        release();
        await olderWrite;
        await expect(lookup.mock.results[0]?.value).resolves.toEqual({
          status: 'missing',
        });
      });
      // The separate Summary bootstrap may also write; only generation's
      // dedicated fallback transaction is in scope for this fix.
      expect(stages.filter(stage => stage.first)).toEqual([]);
      const rows = (
        await owner.execute(
          'SELECT mutations,deletions FROM health_context_generation WHERE singleton=1',
        )
      ).rows;
      expect(rows).toEqual([{ mutations: 7, deletions: 3 }]);
      await waitFor(() =>
        expect(
          screen.getByTestId('overview-artifact-daily-report-create'),
        ).toBeEnabled(),
      );
    } finally {
      release();
      await view.unmount();
    }
  } finally {
    release();
    store.dispose();
    clock.mockRestore();
    AppState.currentState = priorPhase;
    fixture.close();
  }
});
