import { render, screen, waitFor } from '@testing-library/react-native';
import { AppState } from 'react-native';
import { readIsolatedOverview } from '../../storage/secureDatabase';
import OverviewRoute from '../OverviewRoute';
import { setup } from './testSupport/overviewWorkoutCardHarness';

jest.mock('@react-navigation/native', () => ({
  ...jest.requireActual('@react-navigation/native'),
  useIsFocused: jest.fn(() => true),
}));
jest.mock('../../storage/secureDatabase', () => ({
  readIsolatedOverview: jest.fn(),
  openLocalAgentMemoryDatabase: jest.fn(),
  isCurrentLocalAgentMemoryDatabase: jest.fn(),
}));
jest.mock('../../ragConversation/conversationExecutionNative', () => ({
  conversationExecutionNative: jest.fn(),
}));

import { open } from '@op-engineering/op-sqlite';
import { createSecureOverviewReader } from '../../storage/secureOverviewReader';
import { readonlyOpen } from './testSupport/overviewReadOnlySnapshotFixture';
import { healthObservation } from '../../../../../packages/storage/__tests__/localQueryTestSupport';
import {
  openConversationToolLoadStore,
  runSyntheticToolCalls,
} from '../../storage/testSupport/conversationToolLoadFixture';
import {
  openLocalAgentMemoryDatabase,
  isCurrentLocalAgentMemoryDatabase,
} from '../../storage/secureDatabase';
import { saveOverviewMetricSelection } from './metricSelection';
jest.mock('@op-engineering/op-sqlite', () => ({
  IOS_LIBRARY_PATH: 'synthetic',
  isSQLCipher: () => true,
  open: jest.fn(),
}));
// Another Conversation keeps calling local tools while At a Glance opens. The
// workout heart rate still reads HealthKit once and shows its value.
test.each([false, true])(
  'At a Glance workout heart rate during tool calls, tools=%s',
  async enabled => {
    const prior = AppState.currentState;
    AppState.currentState = 'active';
    const lane = await setup();
    const store = await openConversationToolLoadStore();
    try {
      for (const row of [lane.first, lane.second])
        await store.records.put('health_observation', row);
      await saveOverviewMetricSelection(store.records, ['heartRate']);
      jest
        .mocked(openLocalAgentMemoryDatabase)
        .mockResolvedValue(store.database);
      jest
        .mocked(isCurrentLocalAgentMemoryDatabase)
        .mockImplementation(owner => owner === store.database);
      const sampleAt = new Date(Date.now() - 3600000).toISOString();
      await store.records.put('health_observation', {
        ...healthObservation('ordinary-current', 'heart_rate', sampleAt),
        ingestedAt: sampleAt,
        value: { kind: 'quantity', amount: 74, unit: 'count/min' },
      });
      jest.mocked(open).mockImplementation(() => {
        const connection = readonlyOpen(store.f.filename, () => {});
        return {
          ...connection,
          closeOwnedPhysical: async () => connection.close(),
        } as never;
      });
      const reader = createSecureOverviewReader(
        async () => {},
        () => store.database,
        async () => 'test',
        'test.sqlite',
      );
      jest.mocked(readIsolatedOverview).mockImplementation(reader);
      Object.assign(readIsolatedOverview, reader);
      const traffic = enabled ? runSyntheticToolCalls(store) : undefined;
      try {
        if (traffic)
          while (traffic.calls() < 1)
            await new Promise(resolve => setTimeout(resolve, 1));
        const view = await render(
          <OverviewRoute
            appointment={null}
            appointmentState="ready"
            onOpenSchedule={() => {}}
            onEditMetricSelection={() => {}}
          />,
        );
        try {
          await waitFor(
            () => {
              const result = screen.getByTestId(
                'overview-workout-heart-rate-result',
              );
              expect(result).toHaveTextContent(
                /120 BPM|불러오지 못했어요|확인할 수 없어요/,
              );
            },
            { timeout: 18000 },
          );
          const result = screen.getByTestId(
            'overview-workout-heart-rate-result',
          );
          expect(screen.getByText('74 BPM')).toBeVisible();
          expect(result).toHaveTextContent('120 BPM');
          expect(lane.queryWorkoutPeriodHeartRate).toHaveBeenCalledTimes(1);
        } finally {
          await view.unmount();
        }
      } finally {
        await traffic?.stop();
      }
    } finally {
      await store.f.close();
      await lane.close();
      AppState.currentState = prior;
    }
  },
);
