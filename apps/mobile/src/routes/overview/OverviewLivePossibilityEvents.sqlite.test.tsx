import { checkPushedAnalysis } from './testSupport/checkPushedAnalysis';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react-native';
import { useLayoutEffect } from 'react';
import { AppState, type AppStateStatus } from 'react-native';
import { createRecordRepository } from '@orot/storage';
import App from '../../../App';
import { healthObservation } from '../../../../../packages/storage/__tests__/localQueryTestSupport';
import * as AppAi from '../AppConversationScene';
import * as possibilityCard from './OverviewPossibilityArtifact';
import { conversationSavedHistoryDisplayOption } from '../../aiFeatures/integration/conversationSavedHistoryDisplayOption';
import { createAiFeatureServices } from '../../aiFeatures/integration/featureServices';
import { consent } from '../../aiFeatures/integration/featureServiceFixtures';
import { healthContextFixture } from '../../aiFeatures/integration/testSupport/healthContextPersistenceFixture';
import * as possibility from '../../generatedReports/readLatestOwnedPossibility';
import { commitHealthKitChanges } from '../../healthkit/commitHealthKitChanges';
import { answer } from '../../ragConversation/testSupport/structuredPossibilityReportFixture';
import { createConversationArtifactStorage } from '../../storage/conversationArtifactStorage';
import {
  isCurrentLocalAgentMemoryDatabase,
  openLocalAgentMemoryDatabase,
} from '../../storage/secureDatabase';
import {
  startedToolEvent,
  syntheticTurn,
} from '../../storage/testSupport/toolAppendAttributionFixture';
import { registerOverviewNativeSceneFixture } from './testSupport/overviewNativeSceneFixture';
import {
  installProtection,
  openFixture,
  stockSender,
} from './testSupport/overviewPossibilityFixture';

jest.mock('../../ragConversation/conversationExecutionNative');
jest.mock('../../backup/backupSupport', () => ({
  prepareBackupSupport: jest.fn(async () => 'ready'),
}));
jest.mock(
  'react-native-safe-area-context',
  () => require('react-native-safe-area-context/jest/mock').default,
);
jest.mock('../../storage/secureDatabase', () => ({
  openLocalAgentMemoryDatabase: jest.fn(),
  isCurrentLocalAgentMemoryDatabase: jest.fn(),
}));

registerOverviewNativeSceneFixture();

const possibilityError = '저장한 질병 가능성 보고서를 불러오지 못했어요.';

/** The whole App's live At a Glance Possibility card after it displayed a
 * generated report. Ordinary use (an unrelated HealthKit deletion, an app
 * return with a lock, another conversation's tool call) and deleting or
 * editing a row its saved period only aggregated keep it without loading,
 * error or body read. */
test.each([
  'pushed analysis',
  'unrelated HealthKit deletion',
  'app return with lock',
  'another conversation tool call',
  'in-period HealthKit deletion',
  'in-period HealthKit edit',
] as const)('live saved Possibility card follows %s', async event => {
  const phase = AppState.currentState;
  AppState.currentState = 'active';
  const appListeners = new Set<(state: AppStateStatus) => void>();
  const appEvents = jest
    .spyOn(AppState, 'addEventListener')
    .mockImplementation((_, listener) => {
      appListeners.add(listener);
      return { remove: () => appListeners.delete(listener) };
    });
  const fixture = await healthContextFixture();
  const protection = installProtection(true);
  const data = await openFixture(fixture);
  const { send } = stockSender(fixture);
  const actual = AppAi.useAppAiServices;
  const services = {
    ...createAiFeatureServices(consent, {}),
    sendRagMessage: send,
    conversationSessionOptions: () => ({
      ...data.sessionOptions(true),
      readSavedHistoryDisplay: conversationSavedHistoryDisplayOption(
        async () => data.storage,
      ),
    }),
  };
  const supplied = jest
    .spyOn(AppAi, 'useAppAiServices')
    .mockImplementation(dependencies => ({
      ...actual(dependencies),
      services,
    }));
  jest.mocked(openLocalAgentMemoryDatabase).mockResolvedValue(data.database);
  jest
    .mocked(isCurrentLocalAgentMemoryDatabase)
    .mockImplementation(candidate => candidate === data.database);
  const read = jest.spyOn(possibility, 'readLatestOwnedPossibility');
  const Original = possibilityCard.OverviewPossibilityArtifact;
  const states: string[] = [];
  const card = jest
    .spyOn(possibilityCard, 'OverviewPossibilityArtifact')
    .mockImplementation(function ObservedPossibilityCard(props) {
      // Every committed state, including transient ones flushed by act.
      useLayoutEffect(() => {
        states.push(props.artifact.state);
      });
      return <Original {...props} />;
    });
  const repository = createRecordRepository(data.database);
  const healthKitDelete = (id: string) =>
    act(async () => {
      await commitHealthKitChanges(repository, async writer =>
        Number(await writer.delete('health_observation', id)),
      );
    });
  let view: Awaited<ReturnType<typeof render>> | undefined;
  try {
    const tools = createConversationArtifactStorage(data.database);
    await tools.createSession(
      syntheticTurn.sessionId,
      await tools.currentGeneration(),
    );
    view = await render(<App loadRecordings={async () => []} />);
    if (event === 'pushed analysis')
      return await checkPushedAnalysis(
        'possibilities',
        send,
        answer.observations,
        'overview-health-pattern',
      );
    await fireEvent.press(
      await screen.findByTestId('overview-open-analysis-possibilities'),
    );
    const create = 'overview-create-possibility';
    await waitFor(() => expect(screen.getByTestId(create)).toBeEnabled());
    await fireEvent.press(screen.getByTestId(create));
    const overview = screen.getByTestId('overview-analysis-possibilities');
    expect(
      await within(overview).findByText(answer.observations),
    ).toBeVisible();
    const before = read.mock.calls.length;
    states.length = 0;
    if (event.startsWith('in-period')) {
      // The fixture's observation inside the report's saved period. The
      // report was valid when it was saved, so a change of a row it only
      // aggregated keeps it (#3142).
      if (event === 'in-period HealthKit edit')
        await act(async () => {
          await commitHealthKitChanges(repository, async writer => {
            const row = await writer.get('health_observation', 'inside');
            if (row?.value.kind !== 'quantity')
              throw new Error('Missing synthetic observation');
            await writer.put('health_observation', {
              ...row,
              value: { ...row.value, amount: 81 },
            });
            return 0;
          });
        });
      else await healthKitDelete('inside');
      const { rows } = await data.database.execute(
        'SELECT COUNT(*) AS n FROM conversation_artifacts WHERE id IN (SELECT artifact_id FROM conversation_artifact_periods)',
      );
      expect(Number(rows[0]?.n)).toBe(1);
    } else if (event === 'unrelated HealthKit deletion') {
      const record = healthObservation(
        'synthetic-unrelated-2012',
        'heart_rate',
        '2012-01-01T00:00:00Z',
      );
      await act(async () => {
        await repository.put('health_observation', record);
      });
      states.length = 0;
      await healthKitDelete(record.id);
      expect(await repository.get('health_observation', record.id)).toBeNull();
    } else if (event === 'app return with lock') {
      const move = (next: AppStateStatus) =>
        act(async () => {
          AppState.currentState = next;
          appListeners.forEach(listener => listener(next));
          protection.phase();
        });
      await move('inactive');
      await move('background');
      await act(async () => protection.protect(false));
      await act(async () => protection.protect(true));
      await move('active');
    } else {
      await act(async () => {
        await tools.appendToolEvent({
          ...syntheticTurn,
          event: startedToolEvent,
        });
      });
    }
    expect(within(overview).getByText(answer.observations)).toBeVisible();
    expect(screen.queryByText(possibilityError)).toBeNull();
    expect({
      bodyReads: read.mock.calls.length - before,
      loading: states.includes('loading'),
      error: states.includes('error'),
    }).toEqual({ bodyReads: 0, loading: false, error: false });
  } finally {
    await view?.unmount();
    supplied.mockRestore();
    card.mockRestore();
    read.mockRestore();
    appEvents.mockRestore();
    fixture.close();
    AppState.currentState = phase;
  }
});
