import { applyDefinitionSnapshot } from '../../../healthkit/medications/definitions';
import { medication } from '../../../healthkit/medications/testSupport';
import { passThroughRag } from '../../../medicalDocuments/testSupport/syntheticCheckupDocument';
import { createLocalEvidenceData } from '../../../healthEvidence/localEvidenceData';
import { createLocalHealthEvidenceRepository } from '../../../healthEvidence/localEvidenceRepository';
import { t } from '../../../i18n';
import { registerOverviewNativeSceneFixture } from '../../../routes/overview/testSupport/overviewNativeSceneFixture';
import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from '@testing-library/react-native';
import type {
  JsonObject,
  LanguageModelRequest,
  LanguageModelResponse,
} from '@orot/model-runtime';
import { createRecordRepository } from '@orot/storage';
import { createHealthContextReader } from '../../../healthEvidence/healthContext/reader';
import { createConversationArtifactStorage } from '../../../storage/conversationArtifactStorage';
import { conversationExecutionNative } from '../../../ragConversation/conversationExecutionNative';
import { answer } from '../../../ragConversation/testSupport/structuredPossibilityReportFixture';
import { createAiFeatureServices } from '../featureServices';
import { localData } from '../featureServiceFixtures';
import type { AiFeatureLocalData } from '../localData';
import {
  isCurrentLocalAgentMemoryDatabase,
  openLocalAgentMemoryDatabase,
  openLocalStorage,
} from '../../../storage/secureDatabase';
import { reportObservation } from '../testSupport/dailyReportFailureStageFixtures';
import { createMountedShortcutRoundTrip } from '../testSupport/mountedShortcutRoundTrip';
import { stockConversationTemplateTransport } from '../testSupport/stockConversationTemplateTransport';

jest.mock(
  'react-native-safe-area-context',
  () => require('react-native-safe-area-context/jest/mock').default,
);
jest.mock('../../../storage/secureDatabase', () => ({
  openLocalAgentMemoryDatabase: jest.fn(),
  openLocalStorage: jest.fn(),
  isCurrentLocalAgentMemoryDatabase: jest.fn(),
}));
jest.mock('../../../ragConversation/conversationExecutionNative');
registerOverviewNativeSceneFixture();

const prompt = '기록에 근거해서 어떤 질환 가능성이 있는지 보고서를 작성해 줘';

function requestEvidence(messages: LanguageModelRequest['messages']) {
  for (const message of messages) {
    if (message.role !== 'user' || typeof message.content !== 'string')
      continue;
    const text = message.content;
    if (text.startsWith('Allowed citation references (')) {
      const ids: string[] = JSON.parse(text.split('\n').at(-1)!);
      if (ids.length > 0) return ids[0];
    }
    if (!text.startsWith('{')) continue;
    const payload = JSON.parse(text) as {
      records?: { evidenceId?: string; content?: string }[];
    };
    const source = payload.records?.find(row =>
      row.content?.startsWith('health_context: '),
    );
    if (source?.evidenceId) return source.evidenceId;
  }
}

const complete = (text: string): LanguageModelResponse => ({
  text,
  finishReason: 'complete',
  toolCalls: [],
});

test.each([false, true])(
  'the ranked medication tool keeps exact durable provenance with a long encoded concept=%s',
  async long => {
    jest.clearAllMocks();
    let sent = 0;
    let opening = 0;
    stockConversationTemplateTransport(
      'apple',
      () => 'possibilities',
      ({ messages, tools }) => {
        const source = requestEvidence(messages);
        if (source) {
          const response: JsonObject = {
            type: 'result',
            value: { answerKind: 'grounded', answer },
            citations: [source],
          };
          return {
            ...complete(JSON.stringify(response)),
            structuredOutput: response,
          };
        }
        if (
          !sent &&
          tools?.some(tool => tool.name === 'local-personal-records')
        ) {
          sent++;
          return {
            text: '',
            toolCalls: [
              {
                id: 'synthetic-health-context',
                name: 'local-personal-records',
                arguments: { query: 'SyntheticDrug' },
              },
            ],
            finishReason: 'tool_calls',
          };
        }
        return complete(opening++ % 2 ? 'ALLOW' : '기록을 확인할게요.');
      },
    );
    const consent = { authorize: jest.fn(async () => 'authorized' as const) };
    const feature = await createMountedShortcutRoundTrip(
      async database => {
        const repository = createRecordRepository(database);
        const at = '2026-10-02T10:00:00Z';
        if (!(await repository.list('medication_definition')).length) {
          // Real binary keyed-plist envelope for a synthetic concept; no HealthKit account.
          const nativeShape = long
            ? 'YnBsaXN0MDDUAQIDBAUGExZZJGFyY2hpdmVyWCRvYmplY3RzVCR0b3BYJHZlcnNpb25fEA9OU0tleWVkQXJjaGl2ZXKjBwgNVSRudWxs0gkKCwxWJGNsYXNzV2NvbmNlcHSAAl8QHHN5bnRoZXRpYy1tZWRpY2F0aW9uLWNvbmNlcHTSDg8QEVgkY2xhc3Nlc1okY2xhc3NuYW1lohESXxAZSEtIZWFsdGhDb25jZXB0SWRlbnRpZmllclhOU09iamVjdNEUFVRyb290gAESAAGGoAgRGyQpMkRITlNaYmSDiJGcn7vEx8zOAAAAAAAAAQEAAAAAAAAAFwAAAAAAAAAAAAAAAAAAANM='
            : 'c3ludGhldGljLW1lZGljYXRpb24tY29uY2VwdA==';
          await applyDefinitionSnapshot(
            repository,
            {
              status: 'completed',
              availability: 'available',
              readAuthorization: 'notObservable',
              completeSnapshot: true,
              medications: [medication(nativeShape, 'SyntheticDrug')],
            },
            () => at,
          );
        }
        if (!(await repository.get('health_observation', reportObservation.id)))
          await repository.put('health_observation', {
            ...reportObservation,
            effectiveAt: at,
            recordedAt: at,
            ingestedAt: at,
          });
        jest.mocked(openLocalAgentMemoryDatabase).mockResolvedValue(database);
        jest.mocked(openLocalStorage).mockResolvedValue(repository);
        jest
          .mocked(isCurrentLocalAgentMemoryDatabase)
          .mockImplementation(candidate => candidate === database);
        const data: AiFeatureLocalData = {
          ...localData([]).data,
          ...createLocalEvidenceData(database),
          rag: passThroughRag,
          readHealthContext: createHealthContextReader(database),
          repository: createLocalHealthEvidenceRepository(database),
          openConversationArtifactStorage: async () =>
            createConversationArtifactStorage(database),
        };
        const dependencies = {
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
      await waitFor(async () => {
        expect(await feature.storage().listCompletionIdentities()).toHaveLength(
          1,
        );
      });
      expect(sent).toBe(1);
      const assertPersisted = async () => {
        const [completion] = await feature.storage().listCompletionIdentities();
        if (!completion) throw new Error('Expected an exact saved result.');
        const saved = await feature.storage().read(completion.messageId);
        if (!saved) throw new Error('Expected the saved report.');
        const turns = await feature.storage().readToolTurns(saved.sessionId);
        const event = turns
          .flatMap(turn => turn.toolEvents)
          .find(item => item.toolName === 'local-personal-records');
        expect(event).toMatchObject({ status: 'completed', order: 1 });
        expect(event?.sources).toHaveLength(2);
        const exact = event?.sources.find(
          source =>
            source.evidenceId === 'healthkit-medication:' + source.sourceId,
        );
        expect(exact?.sourceId.length).toBe(long ? 356 : 40);
      };
      await assertPersisted();
      expect(
        screen.queryByText(
          t('ragConversation.conversation.toolActivitySaveFailed'),
        ),
      ).toBeNull();
      await feature.reopen();
      await assertPersisted();
      expect(
        await within(
          screen.getByTestId('overview-possibility-artifact'),
        ).findByText(answer.observations),
      ).toBeVisible();
    } finally {
      await feature.close();
      jest.restoreAllMocks();
    }
  },
);
