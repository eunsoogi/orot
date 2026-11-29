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
import {
  expectUnifiedHeartLoading,
  bindFixturePhase,
} from './testSupport/overviewHeartForegroundFixture';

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
  'lock-during-reproof',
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
    const view = await render(<OverviewMetrics />);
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
        expect(screen.queryByText('169 BPM')).toBeNull();
        if (mode === 'interrupted') {
          expect(await screen.findByText('120 BPM')).toBeVisible();
          expect(lane.queryWorkoutPeriodHeartRate).toHaveBeenCalledTimes(2);
          expect(lane.cancelWorkoutPeriodHeartRate).toHaveBeenCalledTimes(1);
        } else {
          expectUnifiedHeartLoading();
          expect(lane.queryWorkoutPeriodHeartRate).toHaveBeenCalledTimes(1);
        }
        return;
      }
      await screen.findByText('120 BPM');
      if (mode === 'external') {
        // The owner remains the same, but a commit from another connection is
        // not a proved app write and may never reuse its admitted display.
        const { DatabaseSync } = require('node:sqlite');
        const peer = new DatabaseSync(storage.filename);
        try {
          peer.exec(
            "INSERT INTO healthkit_sync_checkpoints VALUES ('synthetic-peer','changed','2035-01-01T00:00:00Z')",
          );
        } finally {
          peer.close();
        }
        const proof = lane.holdFirstProtectionProbe();
        const successor = gate();
        lane.queryWorkoutPeriodHeartRate.mockImplementationOnce(async input => {
          await successor.ready;
          return { ...resultFor(input), mean: 131 };
        });
        try {
          await act(async () => {
            phase('inactive');
            phase('background');
            phase('active');
          });
          await proof.entered;
          expect(lane.queryWorkoutPeriodHeartRate).toHaveBeenCalledTimes(1);
          await act(async () => proof.release(true));
          await waitFor(() =>
            expect(lane.queryWorkoutPeriodHeartRate).toHaveBeenCalledTimes(2),
          );
          // The isolated foreign commit retires the old receipt. A new bridge
          // call must prove its own exact current owner before it can paint.
          expect(screen.queryByText('120 BPM')).toBeNull();
          expect(screen.queryByText('131 BPM')).toBeNull();
          await act(async () => successor.release());
          expect(await screen.findByText('131 BPM')).toBeVisible();
          expect(screen.queryByText('120 BPM')).toBeNull();
          expect(lane.queryWorkoutPeriodHeartRate).toHaveBeenCalledTimes(2);
        } finally {
          proof.release(false);
          successor.release();
        }
        return;
      }
      const held = lane.holdFirstProtectionProbe();
      await act(async () => {
        phase('inactive');
        phase('background');
        phase('active');
      });
      await held.entered;
      if (mode === 'cohort') {
        await act(async () => {
          await repository.delete('health_observation', lane.first.id);
          held.release(true);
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
        const readingReceipt = gate();
        const continueReceipt = gate();
        let blocked = false;
        storage.delayWorker(async query => {
          if (
            !blocked &&
            query.includes(
              'SELECT payload_json FROM health_observations WHERE',
            ) &&
            query.includes(' ORDER BY ')
          ) {
            blocked = true;
            readingReceipt.release();
            await continueReceipt.ready;
          }
        });
        try {
          await act(async () => {
            await settleSteps();
            held.release(true);
          });
          await act(async () => readingReceipt.ready);
          expect(result()).toHaveTextContent('120 BPM');
          await act(async () => {
            lane.revoke();
            expect(lane.queryWorkoutPeriodHeartRate).toHaveBeenCalledTimes(1);
            continueReceipt.release();
          });
          expectUnifiedHeartLoading();
          expect(lane.queryWorkoutPeriodHeartRate).toHaveBeenCalledTimes(1);
        } finally {
          continueReceipt.release();
        }
      }
    } finally {
      first.release();
      await view.unmount();
      AppState.currentState = old;
      await lane.close();
    }
  },
);
