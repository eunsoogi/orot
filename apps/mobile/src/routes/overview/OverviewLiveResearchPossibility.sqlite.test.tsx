import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react-native';
import { useLayoutEffect } from 'react';
import { AppState } from 'react-native';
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

const researchSource = 'synthetic-research-source';

/** The whole App's live At a Glance Possibility card for a report built on
 * an earlier answer that cited a saved literature result, which itself
 * depends on a 2012 record. Storage removes such a report with the result
 * (research_artifact_*_descendants), and the result with its own sources.
 * An unrelated HealthKit deletion keeps the card without loading, error or
 * body read; deleting the result's source retracts the report. */
test.each(['unrelated record', 'research result source'] as const)(
  'live Possibility citing a research result follows a HealthKit deletion: %s',
  async deleted => {
    const phase = AppState.currentState;
    AppState.currentState = 'active';
    const fixture = await healthContextFixture();
    installProtection(true);
    const data = await openFixture(fixture);
    const repository = createRecordRepository(data.database);
    await repository.put(
      'health_observation',
      healthObservation(researchSource, 'heart_rate', '2012-02-01T00:00:00Z'),
    );
    const send = researchBackedSend(fixture, data, researchSource);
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
        useLayoutEffect(() => {
          states.push(props.artifact.state);
        });
        return <Original {...props} />;
      });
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
      // The earlier answer and the report both cite the result.
      expect(edges).toHaveLength(2);
      const reportId = String(
        edges.find(edge => edge.artifact_id !== earlierAnswerId)?.artifact_id,
      );
      const record = healthObservation(
        'synthetic-unrelated-2012',
        'heart_rate',
        '2012-01-01T00:00:00Z',
      );
      if (deleted === 'unrelated record')
        await act(async () => {
          await repository.put('health_observation', record);
        });
      const before = read.mock.calls.length;
      states.length = 0;
      await act(async () => {
        await commitHealthKitChanges(repository, async writer =>
          Number(
            await writer.delete(
              'health_observation',
              deleted === 'unrelated record' ? record.id : researchSource,
            ),
          ),
        );
      });
      if (deleted === 'research result source') {
        // Storage removed the result, the earlier answer and the report.
        expect(await data.storage.read(earlierAnswerId)).toBeNull();
        expect(await data.storage.read(reportId)).toBeNull();
        await waitFor(() =>
          expect(within(overview).queryByText(answer.observations)).toBeNull(),
        );
        expect(read.mock.calls.length).toBeGreaterThan(before);
        return;
      }
      expect(await data.storage.read(reportId)).not.toBeNull();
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
      fixture.close();
      AppState.currentState = phase;
    }
  },
);
