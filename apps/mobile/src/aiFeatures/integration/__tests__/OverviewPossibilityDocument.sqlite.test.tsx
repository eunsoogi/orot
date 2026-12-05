// At a Glance Disease Possibility with an imported, not-yet-reviewed checkup
// document: deterministic synthetic model responses drive generation, save,
// first display and reopen. Real model wording is not verified. Synthetic data.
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
import { createLocalEvidenceData } from '../../../healthEvidence/localEvidenceData';
import { createLocalHealthEvidenceRepository } from '../../../healthEvidence/localEvidenceRepository';
import { createConversationArtifactStorage } from '../../../storage/conversationArtifactStorage';
import { conversationExecutionNative } from '../../../ragConversation/conversationExecutionNative';
import { answer } from '../../../ragConversation/testSupport/structuredPossibilityReportFixture';
import {
  saveSyntheticDocument,
  syntheticCheckupDocument,
} from '../../../medicalDocuments/testSupport/syntheticCheckupDocument';
import { createAiFeatureServices } from '../featureServices';
import { localData } from '../featureServiceFixtures';
import type { AiFeatureLocalData } from '../localData';
import {
  isCurrentLocalAgentMemoryDatabase,
  openLocalAgentMemoryDatabase,
  openLocalStorage,
} from '../../../storage/secureDatabase';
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
  openLocalStorage: jest.fn(),
}));
jest.mock('../../../ragConversation/conversationExecutionNative');
registerOverviewNativeSceneFixture();

const prompt =
  '검진 결과 콜레스테롤로 어떤 질환 가능성이 있는지 보고서를 작성해 줘';
const FINDING = '종합건강검진 결과에 LDL 콜레스테롤 162 mg/dL가 기록돼 있어요.';
const LABEL = 'synthetic-checkup.pdf · 검사일 2035-02-20 · 1쪽';
const LATER =
  '이 보고서를 만든 뒤 가져온 문서는 반영되지 않았어요: synthetic-checkup-new.pdf(검사일 미확인). 반영하려면 보고서를 다시 만들어 주세요.';

/** The evidence ID of a returned imported-document excerpt, if any. */
function documentEvidence(messages: LanguageModelRequest['messages']) {
  for (const message of messages) {
    if (message.role !== 'user' || typeof message.content !== 'string')
      continue;
    if (!message.content.startsWith('{')) continue;
    try {
      const payload = JSON.parse(message.content) as {
        records?: { evidenceId?: string; content?: string }[];
        evidence?: { evidenceId?: string; content?: string }[];
      };
      const row = [
        ...(payload.records ?? []),
        ...(payload.evidence ?? []),
      ].find(item => item.content?.startsWith('medical_document: '));
      if (row?.evidenceId) return row.evidenceId;
    } catch {
      // Other user messages are not tool results.
    }
  }
}

const finalRequested = (messages: LanguageModelRequest['messages']) =>
  messages.some(
    message =>
      message.role === 'user' &&
      typeof message.content === 'string' &&
      message.content.startsWith('Allowed citation references ('),
  );

const complete = (text: string): LanguageModelResponse => ({
  text,
  finishReason: 'complete',
  toolCalls: [],
});

test.each(conversationTemplateAdapters)(
  '%s shows an unreviewed checkup finding with its document source in At a Glance and after reopen',
  async adapter => {
    jest.clearAllMocks();
    let final = 0;
    let opening = 0;
    const transport = stockConversationTemplateTransport(
      adapter,
      () => 'possibilities',
      ({ messages, tools }) => {
        const source = documentEvidence(messages);
        if (source && finalRequested(messages)) {
          final++;
          const response: JsonObject = {
            type: 'result',
            value: {
              answerKind: 'grounded',
              answer: { ...answer, observations: FINDING },
            },
            citations: [source],
          };
          return {
            ...complete(JSON.stringify(response)),
            structuredOutput: response,
          };
        }
        if (
          !source &&
          tools?.some(tool => tool.name === 'local-personal-records')
        )
          return {
            text: '',
            toolCalls: [
              {
                id: 'synthetic-document-search',
                name: 'local-personal-records',
                arguments: { query: '콜레스테롤' },
              },
            ],
            finishReason: 'tool_calls',
          };
        return complete(opening++ % 2 ? 'ALLOW' : '기록을 확인할게요.');
      },
    );
    const consent = { authorize: jest.fn(async () => 'authorized' as const) };
    let records: Parameters<typeof saveSyntheticDocument>[0] | undefined;
    const feature = await createMountedShortcutRoundTrip(
      async database => {
        records = database;
        const repository = createRecordRepository(database);
        // An existing document whose text extraction finished; never re-imported.
        if (
          !(await repository.get(
            'source_record',
            syntheticCheckupDocument().id,
          ))
        )
          await saveSyntheticDocument(
            database,
            syntheticCheckupDocument(),
            '2035-02-20T00:00:00+09:00',
          );
        jest.mocked(openLocalAgentMemoryDatabase).mockResolvedValue(database);
        // The current-source check reads the same synthetic store.
        jest.mocked(openLocalStorage).mockResolvedValue(repository);
        jest
          .mocked(isCurrentLocalAgentMemoryDatabase)
          .mockImplementation(candidate => candidate === database);
        const data: AiFeatureLocalData = {
          ...localData([]).data,
          ...createLocalEvidenceData(database),
          rag: {
            index: async () => {},
            search: async (_query, chunks) =>
              chunks.map(chunk => ({
                chunk,
                score: 1,
                lexicalRank: 1,
                vectorRank: 1,
              })),
          },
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
    const expectWidget = async () => {
      const widget = screen.getByTestId('overview-possibility-artifact');
      expect(await within(widget).findByText(FINDING)).toBeVisible();
      expect(within(widget).getByText(LABEL)).toBeVisible();
    };
    try {
      await feature.mount();
      await screen.findByText(
        '아직 이 대화에 저장된 질병 가능성 보고서가 없어요.',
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
      expect(final).toBe(1);
      expect(transport.proposals).toEqual([prompt]);
      const [completion] = await feature.storage().listCompletionIdentities();
      const saved = await feature.storage().read(completion!.messageId);
      expect(saved?.entryIntent).toBe('possibilities');
      expect(saved?.answer).toContain(FINDING);
      expect(
        saved?.sources.flatMap(source =>
          'records' in source ? source.records.map(row => row.kind) : [],
        ),
      ).toContain('evidence_span');
      await expectWidget();
      expect(screen.queryByText(LATER)).toBeNull();
      // A document imported after the report is not added to the saved one.
      await saveSyntheticDocument(
        records!,
        syntheticCheckupDocument(
          '00000000-0000-4000-8000-000000000073',
          'synthetic-checkup-new.pdf',
        ),
        undefined,
        '2099-01-01T00:00:00.000Z',
      );
      await feature.reopen();
      await expectWidget();
      expect(
        within(screen.getByTestId('overview-possibility-artifact')).getByText(
          LATER,
        ),
      ).toBeVisible();
      expect(final).toBe(1);
    } finally {
      await feature.close();
      jest.restoreAllMocks();
    }
  },
);
