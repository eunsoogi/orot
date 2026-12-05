import { notifyLocalSourceDeleted } from '../../storage/localDataClearEvents';
import { act, render, screen, waitFor } from '@testing-library/react-native';
import { AppState } from 'react-native';
import { openOpSqliteFileQueue } from '../../../test-support/opSqliteFileQueueFixture';
import { runPreviouslyRequestedHealthKit } from '../../healthkit/autoSync';
import { healthKitAutoSyncCheckpointKey } from '../../healthkit/autoSyncCheckpoint';
import { healthKitSample } from '../../healthkit/commonObservations/testSupport';
import {
  healthKit,
  page,
} from '../../healthkit/commonObservations/testSyncSupport';
import { openLocalAgentMemoryDatabase } from '../../storage/secureDatabase';
import { bindProtectedLocalRepositories } from '../../storage/workoutStepAnchorContract';
import { OverviewMetrics } from './OverviewMetrics';
import { saveOverviewMetricSelection } from './metricSelection';
import { resultFor, setup } from './testSupport/overviewWorkoutCardHarness';
import { bindFixturePhase } from './testSupport/overviewHeartForegroundFixture';

jest.setTimeout(30000);
jest.mock('@react-navigation/native', () => ({
  ...jest.requireActual('@react-navigation/native'),
  useIsFocused: () => true,
}));
jest.mock('../../storage/secureDatabase', () => ({
  openLocalStorage: jest.fn(),
  openLocalAgentMemoryDatabase: jest.fn(),
  isCurrentLocalAgentMemoryDatabase: jest.fn(),
}));
jest.mock('../../ragConversation/conversationExecutionNative', () => ({
  conversationExecutionNative: jest.fn(),
}));

function gate() {
  let release!: () => void;
  const ready = new Promise<void>(resolve => {
    release = resolve;
  });
  return { ready, release };
}

test.each([
  'interrupted',
  'external',
  'cohort',
  'lock-after-return',
  'lock-during-first-read',
] as const)(
  'embedded Overview admits only the correct workout owner (%s)',
  async mode => {
    const storage = openOpSqliteFileQueue();
    const lane = await setup(storage);
    const db = await openLocalAgentMemoryDatabase();
    const repository = bindProtectedLocalRepositories(
      lane.repository,
      db,
      () => true,
    );
    const old = AppState.currentState;
    AppState.currentState = 'active';
    const now = new Date().toISOString();
    await saveOverviewMetricSelection(repository, ['heartRate']);
    await db.execute('PRAGMA temp_store = MEMORY');
    await repository.putSyncCheckpoint({
      key: healthKitAutoSyncCheckpointKey('steps'),
      value: 'requested',
      updatedAt: now,
    });
    const first = gate();
    const issued = gate();
    const prior = mode === 'interrupted' || mode === 'lock-during-first-read';
    if (prior)
      lane.queryWorkoutPeriodHeartRate.mockImplementationOnce(async request => {
        issued.release();
        await first.ready;
        return { ...resultFor(request), mean: 169 };
      });
    const view = await render(<OverviewMetrics onEdit={jest.fn()} />);
    const phase = bindFixturePhase(lane.transition);
    const settleSteps = () =>
      runPreviouslyRequestedHealthKit(
        {
          repository,
          healthKit: healthKit([
            page({
              addedSamples: [
                healthKitSample('steps', {
                  id: 'held-step',
                  startDate: now,
                  endDate: now,
                }),
              ],
              cursor: 'held-step-anchor',
            }),
          ]),
          now: () => now,
        },
        'automatic',
      );
    const result = () =>
      screen.getByTestId('overview-workout-heart-rate-result');
    try {
      if (prior) {
        await act(async () => issued.ready);
        await act(async () => {
          if (mode === 'lock-during-first-read') lane.revoke();
          else {
            phase('inactive');
            phase('background');
            expect(await settleSteps()).toEqual({
              status: 'complete',
              attemptedFeatures: ['steps'],
            });
            phase('active');
          }
          first.release();
        });
        if (mode === 'lock-during-first-read') {
          // A lock notification neither denies nor blanks the first read:
          // the card settles to a value (the held reply or the selection's
          // ordinary reread), never to the unavailable state.
          await waitFor(() => expect(result()).toHaveTextContent(/\d+ BPM/), {
            timeout: 4000,
          });
          expect(result()).not.toHaveTextContent(/확인할 수 없어요/);
          return;
        }
        expect(screen.queryByText('169 BPM')).toBeNull();
        if (mode === 'interrupted') {
          expect(await screen.findByText('120 BPM')).toBeVisible();
          expect(lane.queryWorkoutPeriodHeartRate).toHaveBeenCalledTimes(2);
          expect(lane.cancelWorkoutPeriodHeartRate).toHaveBeenCalledTimes(1);
        }
        return;
      }
      await screen.findByText('120 BPM');
      // The workout value can paint before the ordinary chart publishes. A
      // return before that publication resumes the whole read by design, so
      // wait for the settled panel; the edit action is enabled only when ready.
      await waitFor(
        () => expect(screen.getByTestId('overview-metrics-edit')).toBeEnabled(),
        { timeout: 10_000 },
      );
      if (mode === 'external') {
        // An unrelated checkpoint from another connection does not change the workout.
        const { DatabaseSync } = require('node:sqlite');
        const peer = new DatabaseSync(storage.filename);
        try {
          // The app connection may briefly hold its write lock; a synchronous
          // peer cannot wait in-thread, so yield and retry.
          for (let attempt = 0; ; attempt++) {
            try {
              peer.exec(
                "INSERT INTO healthkit_sync_checkpoints VALUES ('synthetic-peer','changed','2035-01-01T00:00:00Z')",
              );
              break;
            } catch (error) {
              if (attempt > 100 || !/locked/.test(String(error))) throw error;
              await act(() => new Promise(resolve => setTimeout(resolve, 20)));
            }
          }
        } finally {
          peer.close();
        }
        await act(async () => {
          phase('inactive');
          phase('background');
          phase('active');
        });
        expect(screen.getByText('120 BPM')).toBeVisible();
        expect(lane.queryWorkoutPeriodHeartRate).toHaveBeenCalledTimes(1);
        return;
      }
      await act(async () => {
        phase('inactive');
        phase('background');
        phase('active');
      });
      if (mode === 'cohort') {
        await act(async () => {
          await repository.delete('health_observation', lane.first.id);
          notifyLocalSourceDeleted('local', new Set([lane.first.id]));
        });
        await waitFor(() =>
          expect(lane.queryWorkoutPeriodHeartRate).toHaveBeenCalledTimes(2),
        );
        const [original, next] =
          lane.queryWorkoutPeriodHeartRate.mock.calls.map(
            ([call]) => call.workouts,
          );
        expect(original).toHaveLength(2);
        expect(next).toHaveLength(1);
        expect(await screen.findByText('120 BPM')).toBeVisible();
      } else {
        expect(result()).toHaveTextContent('120 BPM');
        await act(async () => lane.revoke());
        expect(result()).toHaveTextContent('120 BPM');
        expect(lane.queryWorkoutPeriodHeartRate).toHaveBeenCalledTimes(1);
      }
    } finally {
      first.release();
      await view.unmount();
      AppState.currentState = old;
      await lane.close();
    }
  },
);
