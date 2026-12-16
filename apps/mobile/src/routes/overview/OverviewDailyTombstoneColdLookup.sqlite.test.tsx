import '../../../test-support/mocks/conversationExecution';
import { prepareBorrowedDatabase } from '../../../test-support/withMigratedDatabase';
import { render, screen, waitFor } from '@testing-library/react-native';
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

test('the real Overview Daily widget can read an exact tombstone without rebuilding health generation', async () => {
  const fixture = openSqliteTestDatabase(':memory:');
  const stock = fixture.database;
  const writes: string[] = [];
  const owner = guardedNativeDatabase({
    execute: stock.execute,
    transaction: work =>
      stock.transaction(tx =>
        work({
          ...tx,
          execute(sql, bindings) {
            if (
              sql.startsWith(
                'CREATE TABLE IF NOT EXISTS health_context_generation',
              )
            )
              writes.push('health_generation_setup');
            return tx.execute(sql, bindings);
          },
        }),
      ),
  });
  const identity = createDailyReportIdentity('2035-01-01', 'UTC');
  const clock = jest.spyOn(today, 'todayIdentity').mockReturnValue(identity);
  const phase = AppState.currentState;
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
    await owner.execute(
      'INSERT INTO daily_report_heads(identity_key,active_run_id,revision,deleted) VALUES (?,NULL,1,1)',
      [identity.key],
    );
    expect(writes.length).toBeGreaterThan(0);
    writes.length = 0;
    const chart = acquireIndependentReadEpoch(owner);
    expect(chart?.current()).toBe(true);
    const canonical = agentMemoryDatabaseFacade(owner);
    const daily = createDailyReportStorage(canonical);
    const lookup = jest.fn(daily.lookup);
    const dailyReport = createDailyReportRequests({
      currentIdentity: () => identity,
      lookup,
      run: jest.fn(),
    });
    const view = await render(
      <Mounted
        active
        store={store}
        services={{
          dailyReport: {
            ...dailyReport,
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
        expect(
          screen.getByTestId('overview-artifact-daily-report-create'),
        ).toBeEnabled(),
      );
      expect(lookup).toHaveBeenCalledWith(
        identity,
        expect.any(AbortSignal),
        'overview-presentation',
      );
      await expect(lookup.mock.results[0]?.value).resolves.toEqual({
        status: 'deleted',
      });
      expect({ writes, chartCurrent: chart?.current() }).toEqual({
        writes: [],
        chartCurrent: true,
      });
    } finally {
      await view.unmount();
      chart?.dispose();
    }
  } finally {
    store.dispose();
    clock.mockRestore();
    AppState.currentState = phase;
    fixture.close();
  }
});
