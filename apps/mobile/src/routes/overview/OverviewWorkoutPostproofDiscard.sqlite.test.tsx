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

jest.mock('@react-navigation/native', () => ({
  ...jest.requireActual('@react-navigation/native'),
  useIsFocused: () => true,
}));
jest.mock('../../storage/secureDatabase', () => ({
  readIsolatedOverview: jest.fn(),
  openLocalAgentMemoryDatabase: jest.fn(),
  isCurrentLocalAgentMemoryDatabase: jest.fn(),
}));
jest.mock('../../ragConversation/conversationExecutionNative', () => ({
  conversationExecutionNative: jest.fn(),
}));

test.each(['same', 'lock', 'choice'] as const)(
  'same-generation chart discard re-proves only the exact available workout [%s]',
  async mode => {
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
    lane.queryWorkoutPeriodHeartRate.mockImplementationOnce(async request => {
      nativeStarted.release();
      await nativeRelease.reached;
      return resultFor(request);
    });
    let reproof: ReturnType<typeof lane.holdFirstProtectionProbe> | undefined;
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
            }
            return readSelectedOverviewProjection(tx, now);
          },
          snapshot => {
            if (!first) reproof = lane.holdFirstProtectionProbe();
            publish(snapshot);
          },
        );
        outcomes.push(result);
        if (!first) chartReplaced.release();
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
      expect(await screen.findByText('120 BPM')).toBeVisible();
      expect(lane.queryWorkoutPeriodHeartRate).toHaveBeenCalledTimes(2);
      await act(async () => chartRelease.release());
      await act(async () => chartReplaced.reached);
      expect(outcomes).toEqual(['discarded', 'published']);
      expect(screen.getByText('66 BPM')).toBeVisible();
      expect(reproof).toBeDefined();
      await reproof!.entered;
      expect(screen.queryByText('120 BPM')).toBeNull();
      if (mode === 'lock') await act(async () => lane.revoke());
      if (mode === 'choice')
        await saveOverviewMetricSelection(lane.repository, ['steps', 'sleep']);
      await act(async () => reproof?.release(true));
      if (mode === 'same') {
        expect(await screen.findByText('120 BPM')).toBeVisible();
      } else {
        if (mode === 'lock') expect(screen.queryByText('66 BPM')).toBeNull();
        else {
          expect(
            await screen.findByTestId('overview-workout-heart-rate-result'),
          ).toHaveTextContent('건강 기록을 불러오지 못했어요.');
        }
        expect(screen.queryByText('120 BPM')).toBeNull();
      }
      expect(lane.queryWorkoutPeriodHeartRate).toHaveBeenCalledTimes(2);
    } finally {
      chartRelease.release();
      nativeRelease.release();
      reproof?.release(true);
      await view.unmount();
      app.restore();
      AppState.currentState = initialPhase;
      await lane.close();
    }
  },
);
