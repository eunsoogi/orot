import '../../../test-support/mocks/conversationExecution';
import '../../../test-support/mocks/focusedNavigator';
import '../../../test-support/mocks/overviewDatabase';
import { act, render, screen } from '@testing-library/react-native';
import { AppState } from 'react-native';
import {
  openLocalAgentMemoryDatabase,
  readIsolatedOverview,
} from '../../storage/secureDatabase';
import { healthObservation } from '../../../../../packages/storage/__tests__/localQueryTestSupport';
import { openOpSqliteFileQueue } from '../../../test-support/opSqliteFileQueueFixture';
import { conversationExecutionNative } from '../../ragConversation/conversationExecutionNative';
import { acquireIndependentReadEpoch } from '../../storage/protectedReadEpoch';
import { notifyLocalSourceDeleted } from '../../storage/localDataClearEvents';
import { readIndependentOverviewSnapshot } from './independentOverviewSnapshot';
import { readSelectedOverviewProjection } from './selectedOverviewSnapshot';
import {
  gate,
  readonlyOpen,
} from './testSupport/overviewReadOnlySnapshotFixture';
import { ensureHealthContextGeneration } from '../../healthEvidence/healthContext/generation';
import { OverviewMetrics } from './OverviewMetrics';
import { saveOverviewMetricSelection } from './metricSelection';
import { captureOverviewAppState } from './testSupport/overviewHeartForegroundFixture';
import { resultFor, setup } from './testSupport/overviewWorkoutCardHarness';
import * as workoutChart from './overviewWorkoutChartDiscard';
import type { OverviewHeartWorkoutSnapshot } from './overviewHeartGeneration';

test.each([
  'same',
  'lock',
  'choice',
  'same-pending',
  'unknown-pending',
  'owner-pending',
  'delete-pending',
] as const)(
  'same-generation chart discard retains only a current workout [%s]',
  async mode => {
    const holdReplacement = mode.endsWith('-pending');
    const fixture = openOpSqliteFileQueue();
    await fixture.database.execute('PRAGMA journal_mode=WAL');
    const lane = await setup(fixture);
    await ensureHealthContextGeneration(fixture.database);
    const heart = healthObservation(
      'ordinary',
      'heart_rate',
      new Date(Date.now() - 60 * 60_000).toISOString(),
    );
    await lane.repository.put('health_observation', {
      ...heart,
      ingestedAt: new Date().toISOString(),
      value: { kind: 'quantity', amount: 66, unit: 'count/min' },
    });
    const owner = await openLocalAgentMemoryDatabase();
    const bridge = conversationExecutionNative()!;
    const initialPhase = AppState.currentState;
    AppState.currentState = 'active';
    const app = captureOverviewAppState();
    const nativeStarted = gate(),
      nativeRelease = gate();
    const chartStarted = gate(),
      chartRelease = gate(),
      chartReplaced = gate();
    const replacementStarted = gate(),
      replacementRelease = gate();
    let accepted: OverviewHeartWorkoutSnapshot | undefined;
    const originalBind = workoutChart.bindWorkoutChartDiscard;
    const observe = jest
      .spyOn(workoutChart, 'bindWorkoutChartDiscard')
      .mockImplementation(input =>
        originalBind({
          ...input,
          publish(snapshot) {
            if (snapshot.workout.status === 'available') accepted = snapshot;
            input.publish(snapshot);
          },
        }),
      );
    lane.queryWorkoutPeriodHeartRate.mockImplementationOnce(async request => {
      nativeStarted.release();
      await nativeRelease.reached;
      return resultFor(request);
    });
    let reproof: ReturnType<typeof lane.holdFirstProtectionProbe> | undefined;
    let ownerProbe:
      ReturnType<typeof lane.holdFirstProtectionProbe> | undefined;
    let unknownProbe: jest.SpyInstance | undefined;
    const outcomes: string[] = [];
    const isolated = jest.mocked(readIsolatedOverview);
    isolated.mockImplementation(async (now, signal, publish) => {
      const first = isolated.mock.calls.length === 1;
      const epoch = acquireIndependentReadEpoch(owner);
      if (!epoch) throw new Error('Synthetic owner was not admitted.');
      try {
        const result = await readIndependentOverviewSnapshot(
          () => readonlyOpen(fixture.filename, () => {}),
          () => !signal.aborted && epoch.current(),
          async () => (await bridge.protectedDataAvailable()) === true,
          async tx => {
            if (first) {
              chartStarted.release();
              await chartRelease.reached;
            } else if (holdReplacement) {
              replacementStarted.release();
              await replacementRelease.reached;
            }
            return readSelectedOverviewProjection(tx, now);
          },
          snapshot => {
            if (!first) reproof = lane.holdFirstProtectionProbe();
            publish(snapshot);
          },
        );
        outcomes.push(result);
        if (!first || mode === 'lock') chartReplaced.release();
        return result;
      } finally {
        epoch.dispose();
      }
    });
    const view = await render(<OverviewMetrics />);
    try {
      await Promise.all([nativeStarted.reached, chartStarted.reached]);
      const writer = await lane.holdStartupWriter();
      await writer.release();
      await act(async () => nativeRelease.release());
      // The unrelated writer neither retires nor re-reads the workout.
      expect(await screen.findByText('120 BPM')).toBeVisible();
      expect(lane.queryWorkoutPeriodHeartRate).toHaveBeenCalledTimes(1);
      if (mode === 'lock') await act(async () => lane.revoke());
      if (mode === 'choice')
        await act(async () => {
          await saveOverviewMetricSelection(lane.repository, [
            'steps',
            'sleep',
          ]);
        });
      if (holdReplacement) expect(accepted?.snapshotCurrent?.()).toBe(true);
      if (mode === 'unknown-pending')
        unknownProbe = jest
          .spyOn(bridge, 'protectedDataAvailable')
          .mockResolvedValueOnce(null);
      if (mode === 'owner-pending' || mode === 'delete-pending')
        ownerProbe = lane.holdFirstProtectionProbe();
      await act(async () => chartRelease.release());
      if (ownerProbe) {
        await act(async () => ownerProbe!.entered);
        if (mode === 'delete-pending') {
          lane.queryWorkoutPeriodHeartRate.mockImplementationOnce(
            async request => ({ ...resultFor(request), mean: 145 }),
          );
          await act(async () => {
            await lane.repository.delete('health_observation', lane.first.id);
            notifyLocalSourceDeleted('local', new Set([lane.first.id]));
          });
          await act(async () => ownerProbe!.release(true));
          expect(screen.queryByText('120 BPM')).toBeNull();
          await act(async () => replacementStarted.reached);
          await act(async () => replacementRelease.release());
          expect(await screen.findByText('145 BPM')).toBeVisible();
          expect(screen.queryByText('120 BPM')).toBeNull();
          expect(lane.queryWorkoutPeriodHeartRate).toHaveBeenCalledTimes(2);
          expect(
            lane.queryWorkoutPeriodHeartRate.mock.calls[1]?.[0].workouts,
          ).toHaveLength(1);
          return;
        }
        lane.replaceOwner();
        await act(async () => ownerProbe!.release(true));
      }
      if (holdReplacement) {
        await act(async () => replacementStarted.reached);
        expect(outcomes).toEqual(['discarded']);
        expect(accepted?.snapshotCurrent?.()).toBe(mode !== 'owner-pending');
        // Hold the ordinary replacement to distinguish paint retention from a later restore.
        if (mode === 'same-pending') {
          expect(screen.getByText('120 BPM')).toBeVisible();
          expect(
            screen.queryByTestId('overview-widget-skeleton-workoutHeartRate', {
              includeHiddenElements: true,
            }),
          ).toBeNull();
        } else {
          expect(screen.queryByText('120 BPM')).toBeNull();
        }
        expect(lane.queryWorkoutPeriodHeartRate).toHaveBeenCalledTimes(1);
        await act(async () => replacementRelease.release());
      }
      if (mode !== 'lock') await act(async () => chartReplaced.reached);
      if (
        mode === 'same' ||
        mode === 'same-pending' ||
        mode === 'unknown-pending'
      ) {
        expect(outcomes).toEqual(['discarded', 'published']);
        expect(await screen.findByText('66 BPM')).toBeVisible();
        expect(await screen.findByText('120 BPM')).toBeVisible();
        expect(reproof?.probes()).toBe(0);
      } else {
        expect(screen.queryByText('120 BPM')).toBeNull();
        if (mode === 'lock') expect(screen.queryByText('66 BPM')).toBeNull();
      }
      expect(lane.queryWorkoutPeriodHeartRate).toHaveBeenCalledTimes(1);
    } finally {
      chartRelease.release();
      nativeRelease.release();
      replacementRelease.release();
      observe.mockRestore();
      unknownProbe?.mockRestore();
      ownerProbe?.release(true);
      reproof?.release(true);
      await view.unmount();
      app.restore();
      AppState.currentState = initialPhase;
      await lane.close();
    }
  },
);
