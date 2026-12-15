import { fireEvent, screen } from '@testing-library/react-native';
import type { JsonObject, LanguageModelResponse } from '@orot/model-runtime';
import {
  createManualHistoryRepository,
  createRecordRepository,
} from '@orot/storage';
import { createHealthContextReader } from '../../../healthEvidence/healthContext/reader';
import { createConversationArtifactStorage } from '../../../storage/conversationArtifactStorage';
import { createSymptomSummaryStorage } from '../../../storage/symptomSummaryStorage';
import { conversationExecutionNative } from '../../../ragConversation/conversationExecutionNative';
import { possibilityReportTemplate } from '../../../ragConversation/conversationReportTemplate';
import { answer } from '../../../ragConversation/testSupport/structuredPossibilityReportFixture';
import {
  requestEvidence,
  summaryFixtureReady,
  selectedSummaryFixtureReply,
} from '../testSupport/healthSummarySelectionReply';
import { syntheticPossibilityReportWorkflow } from '../testSupport/possibilityReportWorkflow';
import { createAiFeatureServices } from '../featureServices';
import { localData } from '../featureServiceFixtures';
import type { AiFeatureLocalData } from '../localData';
import { openDailyReportDatabase } from '../openDailyReportDatabase';
import { createSummaryArtifactDiscovery } from '../summaryArtifactDiscovery';
import { reportObservation } from '../testSupport/dailyReportFailureStageFixtures';
import { window } from '../testSupport/healthContextPersistenceFixture';
import { createMountedShortcutRoundTrip } from '../testSupport/mountedShortcutRoundTrip';
import {
  conversationTemplateAdapters,
  stockConversationTemplateTransport,
} from '../testSupport/stockConversationTemplateTransport';

jest.mock(
  'react-native-safe-area-context',
  () => require('react-native-safe-area-context/jest/mock').default,
);
jest.mock('../openDailyReportDatabase');
jest.mock('../../../ragConversation/conversationExecutionNative');

const reports = [
  [
    'daily-report',
    '오늘 있었던 건강 기록을 한눈에 볼 보고서로 만들어 줘',
    '오늘의 핵심',
    'daily-report-request',
  ],
  [
    'health-summary',
    '최근 건만 말고 내 건강 기록의 중요한 내용을 정리해 줘',
    '건강 정보 요약',
    'conversation-open-health-summary',
  ],
  [
    'possibilities',
    '기록에 근거해서 어떤 질환 가능성이 있는지 보고서를 작성해 줘',
    '질병 가능성',
    'conversation-open-possibilities',
  ],
] as const;

const complete = (text: string): LanguageModelResponse => ({
  text,
  finishReason: 'complete',
  toolCalls: [],
});

test.each(
  conversationTemplateAdapters.flatMap(adapter =>
    reports.flatMap(([intent, prompt, title, shortcut]) =>
      (['typed', 'shortcut'] as const).map(
        method => [adapter, method, intent, prompt, title, shortcut] as const,
      ),
    ),
  ),
)(
  '%s %s %s renders and commits the same template',
  async (adapter, method, intent, prompt, title, shortcut) => {
    jest.clearAllMocks();
    const possibility = syntheticPossibilityReportWorkflow();
    let final = 0;
    let opening = 0;
    const transport = stockConversationTemplateTransport(
      adapter,
      () => intent,
      request => {
        if (intent === 'possibilities') return possibility.workflow(request);
        const { messages, tools } = request;
        if (intent === 'health-summary') {
          // ChatGPT Plan gets the readiness directive as plain system text,
          // not a response format or a JSON-schema prompt.
          const decision = messages[0];
          const ready =
            summaryFixtureReady(request) ??
            (decision?.role === 'system' &&
            typeof decision.content === 'string' &&
            decision.content.endsWith(
              'Otherwise return only {"decision":"ready_to_finalize"}; do not author an answer.',
            )
              ? { decision: 'ready_to_finalize' }
              : undefined);
          const response = ready ?? selectedSummaryFixtureReply(request);
          if (response) {
            if (!ready) final++;
            return {
              ...complete(JSON.stringify(response)),
              structuredOutput: response,
            };
          }
        } else {
          const source = requestEvidence(messages);
          if (source) {
            final++;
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
        }
        const daily = messages.some(message => {
          if (
            message.role !== 'user' ||
            typeof message.content !== 'string' ||
            !message.content.startsWith('{')
          )
            return false;
          return Array.isArray(JSON.parse(message.content).facts);
        });
        if (daily) {
          final++;
          return complete('{"indexes":[0]}');
        }
        if (tools?.some(tool => tool.name === 'local-health-context'))
          return {
            text: '',
            toolCalls: [
              {
                id: 'synthetic-health-context',
                name: 'local-health-context',
                arguments: { window, topics: ['measurements'] },
              },
            ],
            finishReason: 'tool_calls',
          };
        return complete(opening++ % 2 ? 'ALLOW' : '기록을 확인할게요.');
      },
    );
    const consent = { authorize: jest.fn(async () => 'authorized' as const) };
    const feature = await createMountedShortcutRoundTrip(async database => {
      const repository = createRecordRepository(database);
      const at =
        intent === 'daily-report'
          ? new Date(Date.now() - 1000).toISOString()
          : '2026-10-02T10:00:00Z';
      if (!(await repository.get('health_observation', reportObservation.id)))
        await repository.put('health_observation', {
          ...reportObservation,
          effectiveAt: at,
          recordedAt: at,
          ingestedAt: at,
        });
      jest.mocked(openDailyReportDatabase).mockResolvedValue(database);
      const data: AiFeatureLocalData = {
        ...localData([]).data,
        readHealthContext: createHealthContextReader(database),
        manualHistory: createManualHistoryRepository(database),
        repository: {
          ...localData([]).data.repository,
          readRecord: repository.get.bind(repository),
        },
        openConversationArtifactStorage: async () =>
          createConversationArtifactStorage(database),
        summaryArtifactDiscovery: async registry =>
          createSummaryArtifactDiscovery({
            database,
            storage: createSymptomSummaryStorage(database),
            registry,
            data,
          }),
      };
      const dependencies = {
        loadLocalData: async () => data,
        summaryStorage: async () => createSymptomSummaryStorage(database),
        externalQueryConsent: { authorize: async () => 'denied' as const },
      };
      return {
        services: createAiFeatureServices(consent, dependencies),
        dependencies,
        consent,
      };
    });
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
      if (method === 'typed') {
        await fireEvent.changeText(
          screen.getByTestId('rag-conversation-input'),
          prompt,
        );
        await fireEvent(
          screen.getByTestId('rag-conversation-send'),
          'composerPress',
        );
      } else {
        await fireEvent.press(screen.getByTestId(shortcut));
      }
      if (intent === 'health-summary')
        expect(await screen.findByTestId('health-summary-card')).toBeVisible();
      else expect(await screen.findByText(title)).toBeVisible();
      expect(transport.proposals).toEqual(method === 'typed' ? [prompt] : []);
      expect(intent === 'possibilities' ? possibility.finals() : final).toBe(1);
      const storage = feature.storage();
      const completions = await storage.listCompletionIdentities();
      expect(completions).toHaveLength(1);
      const saved = await storage.read(completions[0]!.messageId);
      expect(saved).toMatchObject(transport.selection);
      if (intent === 'possibilities') {
        expect(saved?.entryIntent).toBe('possibilities');
        expect(saved?.answer).toContain(
          '# ' + possibilityReportTemplate().title,
        );
        expect(saved?.answer).toContain(answer.observations);
      } else {
        expect(
          saved?.[intent === 'daily-report' ? 'dailyReport' : 'healthSummary'],
        ).toBeDefined();
      }
    } finally {
      await feature.close();
      jest.restoreAllMocks();
    }
  },
);
