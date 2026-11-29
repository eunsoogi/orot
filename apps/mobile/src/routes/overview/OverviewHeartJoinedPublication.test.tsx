import { act, render, screen, waitFor } from '@testing-library/react-native';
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
import { OverviewMetrics } from './OverviewMetrics';
import { saveOverviewMetricSelection } from './metricSelection';
import { resultFor, setup } from './testSupport/overviewWorkoutCardHarness';
import {
  expectUnifiedHeartLoading,
  assertHeartPanel,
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

test('publishes the entire protected heart panel after the held workout completes', async () => {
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
  const view = await render(<OverviewMetrics onEdit={jest.fn()} />);
  try {
    await waitFor(() => {
      expect(screen.getByTestId('overview-metrics-edit')).toBeEnabled();
      expect(lane.queryWorkoutPeriodHeartRate).toHaveBeenCalledTimes(1);
    });
    expectUnifiedHeartLoading();
    expect(screen.queryByText('74 BPM')).toBeNull();
    expect(screen.queryByText('120 BPM')).toBeNull();
    await act(async () => openFirst());
    expect(await screen.findByText('120 BPM')).toBeVisible();
    expect(assertHeartPanel()).toHaveTextContent('120 BPM');
  } finally {
    openFirst();
    await view.unmount();
    AppState.currentState = old;
    NativeModules.OrotProviderDiagnostics = oldDiagnostics;
    await lane.close();
  }
});
