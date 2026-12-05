import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react-native';
import { AppState, type AppStateStatus } from 'react-native';
import App from '../../../App';
import { createAppointmentStore } from '../../../test-helpers/appointmentStore';
import { commitHealthKitChanges } from '../../healthkit/commitHealthKitChanges';
import { conversationExecutionNative } from '../../ragConversation/conversationExecutionNative';
import type { ConversationExecutionEvent } from '../../ragConversation/conversationExecutionLease';
import { agentMemoryDatabaseFacade } from '../../storage/agentMemoryDatabaseFacade';
import { createConversationArtifactStorage } from '../../storage/conversationArtifactStorage';
import {
  isCurrentLocalAgentMemoryDatabase,
  openLocalAgentMemoryDatabase,
} from '../../storage/secureDatabase';
import {
  startedToolEvent,
  syntheticTurn,
} from '../../storage/testSupport/toolAppendAttributionFixture';
import { overviewHealthSummaryFixture } from './overviewHealthSummaryFixture';
import * as reportReader from './overviewHealthSummaryRead';
import { registerOverviewNativeSceneFixture } from './testSupport/overviewNativeSceneFixture';

jest.mock('../../ragConversation/conversationExecutionNative');
registerOverviewNativeSceneFixture();
jest.mock('@op-engineering/op-sqlite', () => ({
  IOS_LIBRARY_PATH: 'synthetic',
  isSQLCipher: () => true,
  open: jest.fn(),
}));
jest.mock('../../backup/backupSupport', () => ({
  prepareBackupSupport: jest.fn(async () => 'ready'),
}));
jest.mock(
  'react-native-safe-area-context',
  () => require('react-native-safe-area-context/jest/mock').default,
);
jest.mock('../../agent/execution/useInferenceConsent', () => ({
  useInferenceConsent: () => ({
    consent: require('../../aiFeatures/integration/featureServiceFixtures')
      .consent,
    disclosureSheet: null,
  }),
}));
jest.mock('../../storage/secureDatabase', () => ({
  ...jest.requireActual('../../storage/secureDatabase'),
  openLocalAgentMemoryDatabase: jest.fn(),
  isCurrentLocalAgentMemoryDatabase: jest.fn(),
}));

const summaryError = '결과를 준비하지 못했어요.';

function protection() {
  const watchers = new Set<(event: ConversationExecutionEvent) => void>();
  let available = true;
  jest.mocked(conversationExecutionNative).mockReturnValue({
    bridgeAvailable: true,
    currentPhase: () =>
      AppState.currentState === 'active' ? 'active' : 'background',
    protectedDataAvailable: async () => available,
    begin: async () => true,
    isActive: async () => true,
    end: jest.fn(),
    subscribe(listener) {
      watchers.add(listener);
      return () => watchers.delete(listener);
    },
  });
  return (next: boolean) => {
    available = next;
    for (const watch of watchers)
      watch({ kind: 'protectedData', available: next });
  };
}

/** The whole App's live At a Glance Summary card after it displayed a
 * generated Summary. Ordinary use keeps it without a body read or the
 * failure message; deleting the record its period counts removes the
 * Summary run, which the card reflects. */
test.each([
  'unrelated HealthKit deletion',
  'app return with lock',
  'another conversation tool call',
  'in-period HealthKit deletion',
] as const)('live saved Summary card follows %s', async event => {
  const phase = AppState.currentState;
  AppState.currentState = 'active';
  const appListeners = new Set<(state: AppStateStatus) => void>();
  const appEvents = jest
    .spyOn(AppState, 'addEventListener')
    .mockImplementation((_, listener) => {
      appListeners.add(listener);
      return { remove: () => appListeners.delete(listener) };
    });
  const protect = protection();
  const f = await overviewHealthSummaryFixture();
  const owner = agentMemoryDatabaseFacade(f.database);
  jest.mocked(openLocalAgentMemoryDatabase).mockResolvedValue(owner);
  jest
    .mocked(isCurrentLocalAgentMemoryDatabase)
    .mockImplementation(candidate => candidate === owner);
  const appointments = createAppointmentStore();
  const reads = jest.spyOn(reportReader, 'readOverviewHealthSummary');
  const healthKitDelete = (id: string) =>
    act(async () => {
      await commitHealthKitChanges(f.repository, async writer =>
        Number(await writer.delete('health_observation', id)),
      );
    });
  let view: Awaited<ReturnType<typeof render>> | undefined;
  try {
    const tools = createConversationArtifactStorage(owner);
    await tools.createSession(
      syntheticTurn.sessionId,
      await tools.currentGeneration(),
    );
    view = await render(
      <App
        loadAppointments={async () => appointments.repository}
        loadRecordings={async () => []}
        aiFeatureServiceDependencies={f.dependencies}
      />,
    );
    const create = await screen.findByTestId(
      'overview-artifact-health-summary-create',
    );
    await waitFor(() => expect(create).toBeEnabled());
    await fireEvent.press(create);
    // The card's container remounts when its state changes; query it anew.
    const card = () =>
      within(screen.getByTestId('overview-artifact-health-summary'));
    expect(await card().findByTestId('health-summary-card')).toBeVisible();
    const before = reads.mock.calls.length;
    if (event === 'in-period HealthKit deletion') {
      await healthKitDelete(f.inside.id);
      const { rows } = await f.database.execute(
        'SELECT COUNT(*) AS n FROM symptom_summary_runs',
      );
      expect(Number(rows[0]?.n)).toBe(0);
      await waitFor(() =>
        expect(card().queryByTestId('health-summary-card')).toBeNull(),
      );
      // The removed Summary's surviving turn is not readable: the actual error.
      expect(await card().findByText(summaryError)).toBeVisible();
      expect(reads.mock.calls.length).toBeGreaterThan(before);
      return;
    }
    if (event === 'unrelated HealthKit deletion') {
      const record = {
        ...f.inside,
        id: 'synthetic-unrelated-2012',
        effectiveAt: '2012-01-01T00:00:00Z',
        recordedAt: '2012-01-01T00:00:00Z',
      };
      await act(async () => {
        await f.repository.put('health_observation', record);
      });
      await healthKitDelete(record.id);
      expect(
        await f.repository.get('health_observation', record.id),
      ).toBeNull();
    } else if (event === 'app return with lock') {
      const move = (next: AppStateStatus) =>
        act(async () => {
          AppState.currentState = next;
          appListeners.forEach(listener => listener(next));
        });
      await move('inactive');
      await move('background');
      await act(async () => protect(false));
      await act(async () => protect(true));
      await move('active');
    } else {
      await act(async () => {
        await tools.appendToolEvent({
          ...syntheticTurn,
          event: startedToolEvent,
        });
      });
    }
    expect(card().getByTestId('health-summary-card')).toBeVisible();
    expect(card().queryByText(summaryError)).toBeNull();
    expect(reads.mock.calls.length - before).toBe(0);
    expect(f.synthesize).toHaveBeenCalledTimes(1);
  } finally {
    await view?.unmount();
    reads.mockRestore();
    appEvents.mockRestore();
    AppState.currentState = phase;
    f.close();
  }
});
