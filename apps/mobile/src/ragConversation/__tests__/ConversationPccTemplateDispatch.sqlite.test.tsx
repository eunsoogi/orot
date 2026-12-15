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

jest.mock('../ConversationSavedRecaps', () => ({
  ConversationSavedRecaps: () => null,
}));

test.each(['owned', 'ordinary', 'denied'] as const)(
  'stock selected PCC composer retains owned template inference only with current consent: %s',
  async mode => {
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
              intent: mode === 'ordinary' ? 'ordinary' : 'visit-questions',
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
    >(async () =>
      mode === 'denied'
        ? ('renewal_required' as const)
        : ('authorized' as const),
    );
    const integration = createConversationSummaryIntegration({
      consent: { authorize },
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
      const prompt =
        mode === 'ordinary'
          ? '진료 일정이 언제인지 알려 줘.'
          : '건강 기록을 참고해서 다음 진료에 가져갈 질문을 정리해 줄래?';
      await screen.findByTestId('rag-conversation-input');
      await submitVisitFixturePrompt(prompt);
      await screen.findByText('합성 결과');
      expect(authorize).toHaveBeenCalledTimes(1);
      expect(authorize.mock.calls[0]?.[0]).toMatchObject({
        ...selection,
        remoteProcessing: true,
        allowedScope: { sourceKinds: [] },
        consentScope: { purpose: 'record_conversation' },
      });
      if (mode === 'owned') {
        await screen.findByTestId('inline-visit-regenerate');
        expect(visit.mock.calls[0]?.[4]).toMatchObject({
          intent: 'visit-questions',
        });
      } else {
        expect(screen.queryByTestId('inline-visit-regenerate')).toBeNull();
      }
      expect(generate).toHaveBeenCalledTimes(mode === 'denied' ? 0 : 1);
      expect(local).not.toHaveBeenCalled();
      if (mode !== 'denied') {
        const [request] = generate.mock.calls[0]!;
        expect(
          request.messages.filter(message => message.role !== 'system'),
        ).toEqual([{ role: 'user', content: prompt }]);
      }
      expect(ordinary).toHaveBeenCalledTimes(mode === 'owned' ? 0 : 1);
      expect(visit).toHaveBeenCalledTimes(mode === 'owned' ? 1 : 0);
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
