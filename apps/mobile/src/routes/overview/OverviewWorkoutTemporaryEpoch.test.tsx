import { act, render, screen, waitFor } from '@testing-library/react-native';
import { NativeModules } from 'react-native';
import { openOpSqliteFileQueue } from '../../../test-support/opSqliteFileQueueFixture';
import { saveHealthKitAutoSyncStatus } from '../../healthkit/autoSyncCheckpoint';
import { openLocalAgentMemoryDatabase } from '../../storage/secureDatabase';
import { bindProtectedLocalRepositories } from '../../storage/workoutStepAnchorContract';
import { OverviewWorkoutHeartRateCard } from './OverviewWorkoutHeartRateCard';
import { resultFor, setup } from './testSupport/overviewWorkoutCardHarness';

jest.mock('../../storage/secureDatabase', () => ({
  openLocalAgentMemoryDatabase: jest.fn(),
  isCurrentLocalAgentMemoryDatabase: jest.fn(),
}));
jest.mock('../../ragConversation/conversationExecutionNative', () => ({
  conversationExecutionNative: jest.fn(),
}));

function gate() {
  let release!: () => void;
  const wait = new Promise<void>(resolve => {
    release = resolve;
  });
  return { wait, release };
}

test.each(['settled', 'in-flight', 'real-write', 'lock'] as const)(
  'retains only the exact continuing Overview workout owner (%s)',
  async mode => {
    const lane = await setup(openOpSqliteFileQueue());
    const database = await openLocalAgentMemoryDatabase();
    const repository = bindProtectedLocalRepositories(
      lane.repository,
      database,
      () => true,
    );
    const a = gate();
    const b = gate();
    const enteredA = gate();
    const enteredB = gate();
    const startedNative = gate();
    const native = gate();
    const oldDiagnostics = NativeModules.OrotProviderDiagnostics;
    const report = jest.fn();
    NativeModules.OrotProviderDiagnostics = { enabled: true, report };
    const tasks: Promise<unknown>[] = [];
    if (mode !== 'settled')
      lane.queryWorkoutPeriodHeartRate.mockImplementationOnce(async request => {
        startedNative.release();
        await native.wait;
        return { ...resultFor(request), mean: 125 };
      });
    const view = await render(
      <OverviewWorkoutHeartRateCard active width={304} />,
    );
    try {
      if (mode === 'settled') await screen.findByText('120 BPM');
      else await startedNative.wait;
      tasks.push(
        database.transaction(async tx => {
          await tx.execute('SELECT 1');
          enteredA.release();
          await a.wait;
        }),
      );
      await enteredA.wait;
      tasks.push(
        database.transaction(async tx => {
          await tx.execute(
            mode === 'real-write'
              ? 'UPDATE health_observations SET ingested_at = ingested_at'
              : 'SELECT 1',
          );
          enteredB.release();
          await b.wait;
        }),
      );
      // Use the actual aggregate status writer and scheduler. The ordinary
      // transaction ahead of this typed write temporarily fences the epoch.
      tasks.push(
        saveHealthKitAutoSyncStatus(repository, 'complete', () =>
          new Date().toISOString(),
        ),
      );
      a.release();
      await enteredB.wait;
      await act(async () => {
        if (mode === 'settled') {
          lane.transition('inactive');
          lane.transition('background');
          lane.transition('active');
        } else {
          if (mode === 'lock') lane.revoke();
          native.release();
        }
      });
      if (mode === 'settled') expect(screen.getByText('120 BPM')).toBeVisible();
      expect(lane.queryWorkoutPeriodHeartRate).toHaveBeenCalledTimes(1);
      await act(async () => {
        b.release();
        await Promise.all(tasks);
      });
      if (mode === 'lock') {
        await waitFor(() =>
          expect(
            screen.getByTestId('overview-workout-heart-rate-result'),
          ).toHaveTextContent(/확인할 수 없어요/),
        );
        expect(screen.queryByText('125 BPM')).toBeNull();
      } else {
        await screen.findByText(mode === 'in-flight' ? '125 BPM' : '120 BPM');
      }
      expect(lane.queryWorkoutPeriodHeartRate).toHaveBeenCalledTimes(
        mode === 'real-write' ? 2 : 1,
      );
      if (mode === 'settled' || mode === 'in-flight')
        expect(report).not.toHaveBeenCalledWith(
          'workout_period',
          'overview_cause',
          'ownerRecheck',
        );
    } finally {
      a.release();
      b.release();
      native.release();
      await Promise.allSettled(tasks);
      await view.unmount();
      NativeModules.OrotProviderDiagnostics = oldDiagnostics;
      await lane.close();
    }
  },
);
