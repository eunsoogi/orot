import { prepareConversationCatalogRemoval } from '../../../generatedReports/conversationCatalogExclusions';
import { listGeneratedReports } from '../../../generatedReports/catalog';
import { registerOverviewNativeSceneFixture } from '../../../routes/overview/testSupport/overviewNativeSceneFixture';
import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from '@testing-library/react-native';
import { createRecordRepository } from '@orot/storage';
import { createHealthContextReader } from '../../../healthEvidence/healthContext/reader';
import { createConversationArtifactStorage } from '../../../storage/conversationArtifactStorage';
import { runRagConversationTurn } from '../../../ragConversation/service';
import { conversationExecutionNative } from '../../../ragConversation/conversationExecutionNative';
import { answer } from '../../../ragConversation/testSupport/structuredPossibilityReportFixture';
import { createAiFeatureServices } from '../featureServices';
import { localData } from '../featureServiceFixtures';
import type { AiFeatureLocalData } from '../localData';
import {
  isCurrentLocalAgentMemoryDatabase,
  openLocalAgentMemoryDatabase,
} from '../../../storage/secureDatabase';
import { reportObservation } from '../testSupport/dailyReportFailureStageFixtures';
import { syntheticPossibilityReportWorkflow } from '../testSupport/possibilityReportWorkflow';
import { createMountedShortcutRoundTrip } from '../testSupport/mountedShortcutRoundTrip';
import {
  conversationTemplateAdapters,
  stockConversationTemplateTransport,
} from '../testSupport/stockConversationTemplateTransport';

jest.mock(
  'react-native-safe-area-context',
  () => require('react-native-safe-area-context/jest/mock').default,
);
jest.mock('../../../storage/secureDatabase', () => ({
  openLocalAgentMemoryDatabase: jest.fn(),
  isCurrentLocalAgentMemoryDatabase: jest.fn(),
}));
jest.mock('../../../ragConversation/conversationExecutionNative');
registerOverviewNativeSceneFixture();

const prompt = '기록에 근거해서 어떤 질환 가능성이 있는지 보고서를 작성해 줘';

test.each(conversationTemplateAdapters)(
  '%s keeps the first durable structured report visible after reopening',
  async adapter => {
    jest.clearAllMocks();
    const model = syntheticPossibilityReportWorkflow();
    let toolRequestCount = 0;
    const trace: string[] = [];
    const transport = stockConversationTemplateTransport(
      adapter,
      () => 'possibilities',
      request => {
        if (request.tools?.some(tool => tool.name === 'local-health-context'))
          toolRequestCount++;
        return model.workflow(request);
      },
    );
    // Record only finite stage and outcome labels for this synthetic turn.
    const ragRunner: typeof runRagConversationTurn = async (
      options,
      invocation,
    ) => {
      trace.push(
        'runner',
        `window:${options.workflow.execution.budget.contextWindowTokens ?? 'unknown'}`,
      );
      const outcome = await runRagConversationTurn(
        {
          ...options,
          workflow: {
            ...options.workflow,
            onModelStage(stage, event) {
              trace.push(`${stage}:${event}`);
              options.workflow.onModelStage?.(stage, event);
            },
          },
        },
        invocation,
      );
      trace.push(
        outcome.status === 'failure'
          ? `failure:${outcome.kind}`
          : outcome.status,
      );
      return outcome;
    };
    const consent = { authorize: jest.fn(async () => 'authorized' as const) };
    const feature = await createMountedShortcutRoundTrip(
      async database => {
        const repository = createRecordRepository(database);
        const at = '2026-10-02T10:00:00Z';
        if (!(await repository.get('health_observation', reportObservation.id)))
          await repository.put('health_observation', {
            ...reportObservation,
            effectiveAt: at,
            recordedAt: at,
            ingestedAt: at,
          });
        jest.mocked(openLocalAgentMemoryDatabase).mockResolvedValue(database);
        jest
          .mocked(isCurrentLocalAgentMemoryDatabase)
          .mockImplementation(candidate => candidate === database);
        const data: AiFeatureLocalData = {
          ...localData([]).data,
          readHealthContext: createHealthContextReader(database),
          repository: {
            ...localData([]).data.repository,
            readRecord: repository.get.bind(repository),
          },
          openConversationArtifactStorage: async () =>
            createConversationArtifactStorage(database),
        };
        const dependencies = {
          ragRunner,
          loadLocalData: async () => data,
          externalQueryConsent: { authorize: async () => 'denied' as const },
        };
        return {
          services: createAiFeatureServices(consent, dependencies),
          dependencies,
          consent,
        };
      },
      { archiveOwner: true, overview: true },
    );
    jest.mocked(conversationExecutionNative).mockReturnValue({
      bridgeAvailable: true,
      currentPhase: () => 'active',
      protectedDataAvailable: async () => true,
      subscribe: () => () => {},
      begin: async () => true,
      isActive: async () => true,
      end: () => {},
    });
    try {
      await feature.mount();
      await screen.findByText(
        '아직 저장된 질병 가능성 보고서가 없어요. 건강 기록을 바탕으로 만들 수 있어요.',
      );
      await fireEvent.changeText(
        screen.getByTestId('rag-conversation-input'),
        prompt,
      );
      await waitFor(() =>
        expect(screen.getByTestId('rag-conversation-send').props.disabled).toBe(
          false,
        ),
      );
      await act(async () => {
        screen.getByTestId('rag-conversation-send').props.onComposerPress();
      });
      await waitFor(() => {
        expect({ trace, toolRequestCount, finals: model.finals() }).toEqual({
          trace: expect.arrayContaining(['runner', 'answer']),
          toolRequestCount: expect.any(Number),
          finals: 1,
        });
      });
      await waitFor(async () => {
        expect(await feature.storage().listCompletionIdentities()).toHaveLength(
          1,
        );
      });
      expect(transport.proposals).toEqual([prompt]);
      expect(model.finals()).toBe(1);
      const storage = feature.storage();
      const completions = await storage.listCompletionIdentities();
      expect(completions).toHaveLength(1);
      const saved = await storage.read(completions[0]!.messageId);
      expect(saved).toMatchObject(transport.selection);
      expect(saved?.entryIntent).toBe('possibilities');
      expect(saved?.answer).toContain(answer.observations);
      expect(saved?.sources.map(s => s.reference.sourceKind)).toEqual([
        'personal_record',
      ]);
      expect(saved?.possibilityOriginal?.version).toBe(1);
      expect(
        await within(
          screen.getByTestId('overview-possibility-artifact'),
        ).findByText(answer.observations),
      ).toBeVisible();
      const id = completions[0]!.messageId;
      const prove = async () => {
        const db = feature.database();
        const checkpoints = await db.execute(
          'SELECT input_json, question FROM conversation_requests WHERE id=?',
          [id],
        );
        expect(checkpoints.rows).toHaveLength(1);
        const checkpoint = checkpoints.rows[0];
        expect(checkpoint.question).toBe(prompt);
        expect(checkpoint.input_json).toBeNull();
      };
      await prove();
      await feature.reopen();
      await prove();
      expect(
        await within(
          screen.getByTestId('overview-possibility-artifact'),
        ).findByText(answer.observations),
      ).toBeVisible();
      expect(transport.proposals).toEqual([prompt]);
      expect(model.finals()).toBe(1);
      const db = feature.database();
      const target = (await listGeneratedReports(db)).find(
        item => item.id === id,
      )!;
      const remove = await prepareConversationCatalogRemoval(db, target, {
        current: () => true,
        confirmProtected: async () => true,
      });
      expect(await remove?.()).toBe(true);
      expect(await feature.storage().read(id)).toBeNull();
      const owner = saved!.sessionId;
      expect(
        await feature.storage().readSessionPresentationMany(owner, 0, [id]),
      ).toEqual([
        {
          status: 'authored',
          sessionId: owner,
          id,
          question: prompt,
          createdAt: saved?.createdAt,
        },
      ]);
    } finally {
      await feature.close();
      jest.restoreAllMocks();
    }
  },
);
