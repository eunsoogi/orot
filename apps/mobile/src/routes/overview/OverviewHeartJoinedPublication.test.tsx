import { act, render, screen, waitFor } from '@testing-library/react-native';
import { useIsFocused } from '@react-navigation/native';
import { AppState, NativeModules } from 'react-native';
import { openOpSqliteFileQueue } from '../../../test-support/opSqliteFileQueueFixture';
import { runPreviouslyRequestedHealthKit } from '../../healthkit/autoSync';
import { healthKitAutoSyncCheckpointKey } from '../../healthkit/autoSyncCheckpoint';
import { healthKitSample } from '../../healthkit/commonObservations/testSupport';
import { page } from '../../healthkit/commonObservations/testSyncSupport';
import {
  openLocalAgentMemoryDatabase,
  openLocalStorage,
} from '../../storage/secureDatabase';
import { bindProtectedLocalRepositories } from '../../storage/workoutStepAnchorContract';
import { notifyWorkoutImportCommitted } from '../../healthkit/workoutImportEvents';
import { OverviewMetrics } from './OverviewMetrics';
import { saveOverviewMetricSelection } from './metricSelection';
import { resultFor, setup } from './testSupport/overviewWorkoutCardHarness';
import {
  bindFixturePhase,
  assertHeartPanel,
} from './testSupport/overviewHeartForegroundFixture';

jest.mock('@react-navigation/native', () => ({
  ...jest.requireActual('@react-navigation/native'),
  useIsFocused: jest.fn(),
}));
jest.mock('../../storage/secureDatabase', () => ({
  openLocalStorage: jest.fn(),
  openLocalAgentMemoryDatabase: jest.fn(),
  isCurrentLocalAgentMemoryDatabase: jest.fn(),
}));
jest.mock('../../ragConversation/conversationExecutionNative', () => ({
  conversationExecutionNative: jest.fn(),
}));

test.each([
  'native settles',
  'presentation deadline',
  'source superseded',
  'selection superseded',
  'background during refresh',
] as const)('mounts exact joined generation: %s', async mode => {
  jest.mocked(useIsFocused).mockReturnValue(true);
  const lane = await setup(openOpSqliteFileQueue());
  const database = await openLocalAgentMemoryDatabase();
  const repository = bindProtectedLocalRepositories(
    lane.repository,
    database,
    () => true,
  );
  jest.mocked(openLocalStorage).mockResolvedValue(repository);
  const old = AppState.currentState;
  const oldDiagnostics = NativeModules.OrotProviderDiagnostics;
  const report = jest.fn();
  NativeModules.OrotProviderDiagnostics = { enabled: true, report };
  AppState.currentState = 'active';
  const now = new Date().toISOString();
  const features = [
    'heartRate',
    'restingHeartRate',
    'walkingHeartRateAverage',
  ] as const;
  const pages = new Map(
    features.map((feature, index) => [
      feature,
      page({
        addedSamples: [
          healthKitSample(feature, {
            id: 'sample-' + feature,
            startDate: now,
            endDate: now,
            value: [74, 56, 86][index],
          }),
        ],
        cursor: 'initial-' + feature,
      }),
    ]),
  );
  const steps = page({
    addedSamples: [
      healthKitSample('steps', {
        id: 'real-step-1',
        startDate: now,
        endDate: now,
        value: 643,
      }),
    ],
    cursor: 'step-1',
  });
  const bridge = {
    querySampleChanges: jest.fn(async ({ feature }: { feature: string }) => {
      if (feature === 'steps') return steps;
      const match = pages.get(feature as (typeof features)[number]);
      if (!match) throw new Error('Unexpected synthetic feature.');
      return match;
    }),
  };
  const run = () =>
    runPreviouslyRequestedHealthKit(
      { repository, healthKit: bridge, now: () => now },
      'automatic',
    );
  const selectImport = (
    feature: Parameters<typeof healthKitAutoSyncCheckpointKey>[0],
    enabled = true,
  ) =>
    repository.transaction(writer =>
      writer.putSyncCheckpoint({
        key: healthKitAutoSyncCheckpointKey(feature),
        value: enabled ? 'requested' : 'disabled',
        updatedAt: now,
      }),
    );
  await saveOverviewMetricSelection(repository, ['heartRate']);
  // Match the stock warm memory-only read path, so no setup PRAGMA is a confounder.
  await database.execute('PRAGMA temp_store = MEMORY');
  for (const feature of features) await selectImport(feature);
  await run();
  for (const feature of features) await selectImport(feature, false);
  await selectImport('steps');
  bridge.querySampleChanges.mockClear();
  let openFirst!: () => void;
  const first = new Promise<void>(resolve => {
    openFirst = resolve;
  });
  lane.queryWorkoutPeriodHeartRate.mockImplementationOnce(async input => {
    await first;
    return resultFor(input);
  });
  const stockSetTimeout = globalThis.setTimeout;
  let deadline: (() => void) | undefined;
  globalThis.setTimeout = new Proxy(stockSetTimeout, {
    apply(target, receiver, args) {
      if (args[1] === 15_000 && mode === 'presentation deadline')
        deadline = args[0];
      return Reflect.apply(target, receiver, args);
    },
  });
  const view = await render(<OverviewMetrics onEdit={jest.fn()} />);
  try {
    await waitFor(() => {
      expect(screen.getByTestId('overview-metrics-edit')).toBeEnabled();
      expect(lane.queryWorkoutPeriodHeartRate).toHaveBeenCalledTimes(1);
    });
    expect(await screen.findByText('74 BPM')).toBeVisible();
    // The pending workout row shows after the shared loading delay.
    expect(
      await screen.findByLabelText('저장된 건강 기록을 불러오는 중…'),
    ).toBeVisible();
    expect(screen.queryByText('120 BPM')).toBeNull();
    if (mode === 'presentation deadline') {
      expect(deadline).toBeDefined();
      await act(async () => deadline?.());
      expect(await screen.findByText('74 BPM')).toBeVisible();
      expect(screen.queryByText('120 BPM')).toBeNull();
      await act(async () => openFirst());
      expect(screen.queryByText('120 BPM')).toBeNull();
    } else if (mode === 'source superseded') {
      lane.queryWorkoutPeriodHeartRate.mockImplementationOnce(async input => ({
        ...resultFor(input),
        mean: 146,
      }));
      await act(async () => notifyWorkoutImportCommitted());
      expect(await screen.findByText('146 BPM')).toBeVisible();
      expect(lane.queryWorkoutPeriodHeartRate).toHaveBeenCalledTimes(2);
      await act(async () => openFirst());
      expect(screen.queryByText('120 BPM')).toBeNull();
    } else if (mode === 'selection superseded') {
      jest.mocked(useIsFocused).mockReturnValue(false);
      await view.rerender(<OverviewMetrics />);
      await saveOverviewMetricSelection(repository, ['sleep', 'steps']);
      jest.mocked(useIsFocused).mockReturnValue(true);
      await view.rerender(<OverviewMetrics />);
      await waitFor(() =>
        expect(screen.queryByTestId('overview-heart-panel')).toBeNull(),
      );
      await act(async () => openFirst());
      expect(screen.queryByTestId('overview-heart-panel')).toBeNull();
      expect(lane.queryWorkoutPeriodHeartRate).toHaveBeenCalledTimes(1);
    } else if (mode === 'background during refresh') {
      await act(async () => openFirst());
      expect(await screen.findByText('120 BPM')).toBeVisible();
      let release!: () => void;
      const pending = new Promise<void>(resolve => {
        release = resolve;
      });
      const phase = bindFixturePhase(lane.transition);
      try {
        lane.queryWorkoutPeriodHeartRate
          .mockImplementationOnce(async input => {
            await pending;
            return { ...resultFor(input), mean: 146 };
          })
          .mockImplementationOnce(async input => ({
            ...resultFor(input),
            mean: 153,
          }));
        await act(async () => notifyWorkoutImportCommitted());
        await waitFor(() =>
          expect(lane.queryWorkoutPeriodHeartRate).toHaveBeenCalledTimes(2),
        );
        expect(screen.getByText('120 BPM')).toBeVisible();
        await act(async () => {
          phase('background');
        });
        expect(screen.getByText('120 BPM')).toBeVisible();
        await act(async () => {
          phase('active');
        });
        expect(await screen.findByText('153 BPM')).toBeVisible();
        await act(async () => release());
        expect(screen.queryByText('146 BPM')).toBeNull();
        expect(lane.queryWorkoutPeriodHeartRate).toHaveBeenCalledTimes(3);
      } finally {
        release();
      }
    } else {
      await act(async () => openFirst());
      expect(await screen.findByText('120 BPM')).toBeVisible();
      expect(assertHeartPanel()).toHaveTextContent('120 BPM');
    }
  } finally {
    openFirst();
    await view.unmount();
    globalThis.setTimeout = stockSetTimeout;
    AppState.currentState = old;
    NativeModules.OrotProviderDiagnostics = oldDiagnostics;
    await lane.close();
  }
});
