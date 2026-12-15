import { render, screen, waitFor } from '@testing-library/react-native';
import type { ExecutionConsentPort } from '@orot/agent-runtime';
import { APPLE_PCC_PROVIDER_ID } from '@orot/provider-apple';
import { ConversationScreen } from '../ConversationScreen';
import { ConversationSessionsProvider } from '../ConversationSessionsContext';
import type { ConversationScreenProps } from '../ConversationScreenProps';
import type { ConversationExecutionAdapter } from '../conversationExecutionLease';
import { setup } from '../testSupport/continuousSessionFixture';
import {
  countVisitFixtureCompletions,
  renderMountedVisitTemplate,
  submitVisitFixturePrompt,
} from '../testSupport/mountedVisitTemplateFixture';
import { appointment } from '../../agent/visitQuestions/testSupport/persistenceFixtures';
import { continuousSessionOption } from '../../aiFeatures/integration/continuousSessionOption';
import { captureNativeConversationSelectionWitness } from '../../aiFeatures/integration/conversationNativeSelectionWitness';
import { createConversationSummaryIntegration } from '../../aiFeatures/integration/conversationSummaryIntegration';
import { LocalEvidenceReferenceRegistry } from '../../aiFeatures/integration/evidenceRegistry';
import {
  requireSelectedAi,
  resolveSelectedAiProvider,
} from '../../aiFeatures/integration/provider';
import {
  appleFoundationModelsNativeBridge,
  applePrivateCloudComputeNativeBridge,
} from '../../providers/apple/nativeBridge';
import { providerSelectionStore } from '../../providers/selection/keychainSelectionStore';
import { APPLE_PCC_MODEL_ID } from '../../providers/selection/privateCloudCompute';

const mockDaily = jest.fn(async () => ({
  status: 'answer' as const,
  answer: '합성 일일 보고서',
  citations: [],
}));
const mockSummary = jest.fn(async () => ({
  status: 'answer' as const,
  answer: '합성 건강 요약',
  citations: [],
}));
jest.mock('../../aiFeatures/integration/conversationDailyReport', () => ({
  createConversationDailyReport: () => mockDaily,
}));
jest.mock('../../aiFeatures/integration/conversationHealthSummary', () => ({
  createConversationHealthSummary: () => mockSummary,
}));

jest.mock('../ConversationSavedRecaps', () => ({
  ConversationSavedRecaps: () => null,
}));

test.each([
  ['visit-questions', '다음 진료에 가져갈 질문을 만들어 줘'],
  ['daily-report', '오늘의 보고서를 만들어 줘'],
  ['health-summary', '내 건강 기록을 요약해 줘'],
  ['possibilities', '질병 가능성 보고서를 작성해 줘'],
  ['ordinary', '건강 요약 기능은 어떻게 동작해?'],
] as const)(
  'mounted selected-provider proposal reaches the corresponding workflow: %s',
  async (mode, prompt) => {
    mockDaily.mockClear();
    mockSummary.mockClear();
    const fixture = await setup();
    const selection = {
      providerId: APPLE_PCC_PROVIDER_ID,
      modelId: APPLE_PCC_MODEL_ID,
    };
    jest.spyOn(providerSelectionStore, 'load').mockResolvedValue(selection);
    jest
      .spyOn(providerSelectionStore, 'liveWitness')
      .mockReturnValue(() => true);
    jest
      .spyOn(applePrivateCloudComputeNativeBridge, 'getAvailability')
      .mockResolvedValue({ status: 'available' });
    const generate = jest
      .spyOn(applePrivateCloudComputeNativeBridge, 'generate')
      .mockResolvedValue({
        text: 'This must not display.',
        finishReason: 'tool_calls',
        toolCalls: [
          {
            id: 'synthetic-proposal',
            name: 'propose_conversation_template',
            arguments: {
              intent: mode,
            },
          },
        ],
      });
    const local = jest.spyOn(appleFoundationModelsNativeBridge, 'generate');
    const select = async () =>
      requireSelectedAi(await resolveSelectedAiProvider());
    const execution: ConversationExecutionAdapter = {
      bridgeAvailable: true,
      currentPhase: () => 'active',
      protectedDataAvailable: async () => true,
      begin: async () => true,
      isActive: async () => true,
      end: jest.fn(),
      subscribe: () => () => {},
    };
    const finish: ConversationScreenProps['onSend'] = async (
      question,
      _history,
      signal,
      observer,
    ) => {
      const { rows } = await fixture.database.execute(
        "SELECT id FROM conversation_requests WHERE status = 'active'",
      );
      expect(rows).toEqual([{ id: observer?.retentionRequestId }]);
      await observer?.onRetentionCandidate?.(
        {
          question,
          answer: '합성 결과',
          ...selection,
          sources: [],
          citations: [],
        },
        signal!,
      );
      return { status: 'answer', answer: '합성 결과', citations: [] };
    };
    const ordinary = jest.fn(finish);
    const visit = jest.fn<
      ReturnType<NonNullable<ConversationScreenProps['prepareVisitQuestions']>>,
      Parameters<NonNullable<ConversationScreenProps['prepareVisitQuestions']>>
    >(async (...args) => ({
      ...(await finish(...args)),
      status: 'answer',
      answer: '합성 결과',
      citations: [],
      visitQuestions: {
        appointment,
        review: {
          ownerKey: 'synthetic',
          items: [],
          caveats: [],
          expectedSavedQuestions: [],
        },
        validateSource: async () => true,
      },
    }));
    const authorize = jest.fn<
      Promise<'renewal_required' | 'authorized'>,
      Parameters<ExecutionConsentPort['authorize']>
    >(async () => 'authorized' as const);
    const integration = createConversationSummaryIntegration({
      consent: { authorize },
      dailyReport: {} as never,
      dailyReportSources: jest.fn() as never,
      dependencies: {},
      loadData: async () => {
        throw new Error('The proposal must not read records');
      },
      selectedAi: select,
      registry: new LocalEvidenceReferenceRegistry(),
      diseaseRunner: jest.fn(),
      sendRagMessage: ordinary,
      loadSavedVisitQuestions: jest.fn(),
    });
    const view = await render(
      <ConversationSessionsProvider
        options={{
          ...fixture.options,
          ...continuousSessionOption(
            select,
            async () => fixture.storage,
            captureNativeConversationSelectionWitness,
          ),
          execution,
        }}
      >
        <ConversationScreen
          onSend={integration.sendRagMessage}
          prepareVisitQuestions={visit}
          renderVisitQuestions={renderMountedVisitTemplate}
          onBack={jest.fn()}
          onOpenSource={jest.fn()}
        />
      </ConversationSessionsProvider>,
    );
    try {
      await screen.findByTestId('rag-conversation-input');
      await submitVisitFixturePrompt(prompt);
      await screen.findByText(
        mode === 'daily-report'
          ? '합성 일일 보고서'
          : mode === 'health-summary'
            ? '합성 건강 요약'
            : '합성 결과',
      );
      expect(authorize).toHaveBeenCalledTimes(1);
      expect(authorize.mock.calls[0]?.[0]).toMatchObject({
        ...selection,
        remoteProcessing: true,
        allowedScope: { sourceKinds: [] },
        consentScope: { purpose: 'record_conversation' },
      });
      if (mode === 'visit-questions') {
        await screen.findByTestId('inline-visit-regenerate');
        expect(visit.mock.calls[0]?.[4]).toMatchObject({
          intent: 'visit-questions',
        });
      } else {
        expect(screen.queryByTestId('inline-visit-regenerate')).toBeNull();
      }
      expect(generate).toHaveBeenCalledTimes(1);
      expect(local).not.toHaveBeenCalled();
      {
        const [request] = generate.mock.calls[0]!;
        expect(
          request.messages.filter(message => message.role !== 'system'),
        ).toEqual([{ role: 'user', content: prompt }]);
      }
      expect(ordinary).toHaveBeenCalledTimes(
        mode === 'ordinary' || mode === 'possibilities' ? 1 : 0,
      );
      if (mode === 'possibilities')
        expect(ordinary.mock.calls[0]?.[4]).toMatchObject({
          intent: 'possibilities',
          typedPossibilityReport: true,
        });
      expect(visit).toHaveBeenCalledTimes(mode === 'visit-questions' ? 1 : 0);
      expect(mockDaily).toHaveBeenCalledTimes(mode === 'daily-report' ? 1 : 0);
      expect(mockSummary).toHaveBeenCalledTimes(
        mode === 'health-summary' ? 1 : 0,
      );
      if (
        mode === 'ordinary' ||
        mode === 'possibilities' ||
        mode === 'visit-questions'
      )
        await waitFor(async () =>
          expect(await countVisitFixtureCompletions(fixture.database)).toBe(1),
        );
    } finally {
      await view.unmount();
      jest.restoreAllMocks();
      fixture.store.dispose();
      fixture.close();
    }
  },
);
