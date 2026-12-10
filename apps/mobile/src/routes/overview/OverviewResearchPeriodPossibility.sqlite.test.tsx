import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react-native';
import { AppState } from 'react-native';
import { createRecordRepository } from '@orot/storage';
import App from '../../../App';
import { healthObservation } from '../../../../../packages/storage/__tests__/localQueryTestSupport';
import * as AppAi from '../AppConversationScene';
import { conversationSavedHistoryDisplayOption } from '../../aiFeatures/integration/conversationSavedHistoryDisplayOption';
import { createAiFeatureServices } from '../../aiFeatures/integration/featureServices';
import { consent } from '../../aiFeatures/integration/featureServiceFixtures';
import { healthContextFixture } from '../../aiFeatures/integration/testSupport/healthContextPersistenceFixture';
import * as possibility from '../../generatedReports/readLatestOwnedPossibility';
import { commitObservedCommonPage } from '../../healthkit/commonObservations/commitObservedCommonPage';
import { answer } from '../../ragConversation/testSupport/structuredPossibilityReportFixture';
import { createConversationArtifactStorage } from '../../storage/conversationArtifactStorage';
import {
  isCurrentLocalAgentMemoryDatabase,
  openLocalAgentMemoryDatabase,
} from '../../storage/secureDatabase';
import { syntheticTurn } from '../../storage/testSupport/toolAppendAttributionFixture';
import {
  earlierAnswerId,
  researchBackedSend,
} from './testSupport/researchBackedSender';
import { registerOverviewNativeSceneFixture } from './testSupport/overviewNativeSceneFixture';
import {
  installProtection,
  openFixture,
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
const counted = healthObservation(
  'healthkit:heartRate:synthetic-counted',
  'heart_rate',
  '2012-02-01T09:00:00Z',
);

/** The whole App's live At a Glance Possibility card for a report built on
 * an earlier answer that cited a saved literature result. The result counts
 * the 2012 measurement period and belongs to the report's conversation.
 * A heart rate import that adds or edits a row in that period makes storage
 * remove the result and every report derived from it, without deleting any
 * record; the card retracts. Hiding the result's conversation makes the
 * report unreadable; undoing it makes the card read it again. */
test.each([
  'new heart rate in period',
  'edited heart rate in period',
  'new heart rate outside period',
  'hide and undo origin conversation',
] as const)(
  'live Possibility citing a period research result follows %s',
  async change => {
    const phase = AppState.currentState;
    AppState.currentState = 'active';
    const fixture = await healthContextFixture();
    installProtection(true);
    const data = await openFixture(fixture);
    const repository = createRecordRepository(data.database);
    await repository.put('health_observation', counted);
    const send = researchBackedSend(fixture, data, {
      fromInclusive: '2012-02-01T00:00:00Z',
      toExclusive: '2012-02-03T00:00:00Z',
      originSession: syntheticTurn.sessionId,
    });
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
    let view: Awaited<ReturnType<typeof render>> | undefined;
    try {
      const tools = createConversationArtifactStorage(data.database);
      await tools.createSession(
        syntheticTurn.sessionId,
        await tools.currentGeneration(),
      );
      view = await render(<App loadRecordings={async () => []} />);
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
      const { rows: edges } = await data.database.execute(
        "SELECT artifact_id FROM conversation_artifact_sources WHERE record_kind = 'generated_research'",
      );
      const reportId = String(
        edges.find(edge => edge.artifact_id !== earlierAnswerId)?.artifact_id,
      );
      const shown = () =>
        within(overview).queryByText(answer.observations) !== null;
      if (change === 'hide and undo origin conversation') {
        const generation = await tools.currentGeneration();
        let version: number | null = null;
        await act(async () => {
          version = await tools.hideSession(
            syntheticTurn.sessionId,
            0,
            generation,
          );
        });
        await waitFor(() => expect(shown()).toBe(false));
        const hiddenReads = read.mock.calls.length;
        await act(async () => {
          await tools.undoHiddenSession(
            syntheticTurn.sessionId,
            version!,
            generation,
          );
        });
        expect(await data.storage.read(reportId)).not.toBeNull();
        await waitFor(() => expect(shown()).toBe(true));
        expect(read.mock.calls.length).toBeGreaterThan(hiddenReads);
        expect(screen.queryByText(possibilityError)).toBeNull();
        return;
      }
      const candidate =
        change === 'edited heart rate in period'
          ? { ...counted, value: { ...counted.value, amount: 81 } }
          : healthObservation(
              'healthkit:heartRate:synthetic-new',
              'heart_rate',
              change === 'new heart rate in period'
                ? '2012-02-01T14:00:00Z'
                : '2012-01-01T00:00:00Z',
            );
      const before = read.mock.calls.length;
      await act(async () => {
        await commitObservedCommonPage({
          repository,
          feature: 'heartRate',
          candidates: [candidate],
          deletedIds: new Set(),
          cursorToCommit: 'synthetic-next',
          checkpointKey: 'synthetic-heart-rate',
          now: () => '2026-10-05T00:00:00.000Z',
          assertCurrent() {},
        });
      });
      if (change === 'new heart rate outside period') {
        expect(await data.storage.read(reportId)).not.toBeNull();
        expect(shown()).toBe(true);
        expect(read.mock.calls.length - before).toBe(0);
        return;
      }
      // #3142: an in-period HealthKit change keeps the saved research
      // result, the earlier answer and the report.
      expect(await data.storage.read(earlierAnswerId)).not.toBeNull();
      expect(await data.storage.read(reportId)).not.toBeNull();
    } finally {
      await view?.unmount();
      supplied.mockRestore();
      read.mockRestore();
      fixture.close();
      AppState.currentState = phase;
    }
  },
);
