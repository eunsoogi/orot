import { render, screen, waitFor } from '@testing-library/react-native';
import { APPLE_PCC_PROVIDER_ID } from '@orot/provider-apple';
import { createConversationRetentionBridge } from '../../aiFeatures/integration/conversationRetentionBridge';
import { continuousSessionOption } from '../../aiFeatures/integration/continuousSessionOption';
import { captureNativeConversationSelectionWitness } from '../../aiFeatures/integration/conversationNativeSelectionWitness';
import { createConversationSummaryIntegration } from '../../aiFeatures/integration/conversationSummaryIntegration';
import {
  requireSelectedAi,
  resolveSelectedAiProvider,
} from '../../aiFeatures/integration/provider';
import { applePrivateCloudComputeNativeBridge } from '../../providers/apple/nativeBridge';
import { providerSelectionStore } from '../../providers/selection/keychainSelectionStore';
import { APPLE_PCC_MODEL_ID } from '../../providers/selection/privateCloudCompute';
import { ConversationScreen } from '../ConversationScreen';
import { ConversationSessionsProvider } from '../ConversationSessionsContext';
import type { ConversationScreenProps } from '../ConversationScreenProps';
import type { ConversationExecutionAdapter } from '../conversationExecutionLease';
import { runRagConversationTurn } from '../service';
import { setup } from '../testSupport/continuousSessionFixture';
import {
  canonicalPossibilityFixture,
  submitPossibilityFixture,
} from '../testSupport/semanticPossibilityBookmarkFixture';
import { answer } from '../testSupport/structuredPossibilityReportFixture';

jest.mock('../ConversationSavedRecaps', () => ({
  ConversationSavedRecaps: () => null,
}));

test('typed model-selected Possibilities renders and commits its validated report once', async () => {
  const f = await setup();
  const selection = {
    providerId: APPLE_PCC_PROVIDER_ID,
    modelId: APPLE_PCC_MODEL_ID,
  };
  jest.spyOn(providerSelectionStore, 'load').mockResolvedValue(selection);
  jest.spyOn(providerSelectionStore, 'liveWitness').mockReturnValue(() => true);
  jest
    .spyOn(applePrivateCloudComputeNativeBridge, 'getAvailability')
    .mockResolvedValue({ status: 'available' });
  const proposal = jest
    .spyOn(applePrivateCloudComputeNativeBridge, 'generate')
    .mockResolvedValue({
      text: '',
      finishReason: 'tool_calls',
      toolCalls: [
        {
          id: 'choice',
          name: 'propose_conversation_template',
          arguments: { intent: 'possibilities' },
        },
      ],
    });
  const selected = async () =>
    requireSelectedAi(await resolveSelectedAiProvider());
  const canonical = canonicalPossibilityFixture(f.item.evidenceId);
  const chunk = f.registry.toSearchChunk(f.item, 'synthetic local evidence', {
    status: 'unreviewed',
  });
  const execution: ConversationExecutionAdapter = {
    bridgeAvailable: true,
    currentPhase: () => 'active',
    protectedDataAvailable: async () => true,
    begin: async () => true,
    isActive: async () => true,
    end: jest.fn(),
    subscribe: () => () => {},
  };
  const send = jest.fn<
    ReturnType<ConversationScreenProps['onSend']>,
    Parameters<ConversationScreenProps['onSend']>
  >(async (question, _history, signal, observer, context) => {
    expect(context).toMatchObject({
      intent: 'possibilities',
      typedPossibilityReport: true,
    });
    if (!signal || !observer?.onRetentionCandidate)
      throw new Error('Missing retained owner');
    const bridge = createConversationRetentionBridge({
      observer,
      signal,
      registry: f.registry,
      question,
      ...selection,
      entryContext: context,
    });
    const result = await runRagConversationTurn(
      {
        ...canonical.options,
        question,
        entryIntent: context!.intent,
        authoredCurrentRequest: true,
        typedPossibilityReport: context!.typedPossibilityReport,
        loadCurrentEvidence: async () => ({
          batch: {
            items: [f.item],
            coverage: [
              {
                sourceKind: 'personal_record',
                searchedSourceIds: [f.item.sourceId],
                returnedCount: 1,
                resultLimit: 1,
                gaps: [],
                truncated: false,
              },
            ],
            conflicts: [],
          },
          chunks: [chunk],
        }),
        rag: { search: jest.fn(async () => [{ chunk, score: 1 }] as never) },
        resolveLocalEvidenceIdentity: ref => f.registry.resolve(ref),
        onValidatedEvidence: bridge.onValidatedEvidence,
        workflow: {
          ...canonical.options.workflow,
          provider: {
            ...canonical.options.workflow.provider,
            id: selection.providerId,
          },
          revalidateEvidence: (refs, abortSignal) =>
            f.registry.revalidateEvidence(refs, abortSignal),
          execution: {
            ...canonical.options.workflow.execution,
            ...selection,
            allowedScope: { sourceKinds: ['personal_record'] },
          },
        },
      },
      { signal },
    );
    const completed = await bridge.finish(result);
    expect(completed.retained).toBe(true);
    return completed.outcome;
  });
  const authorize = jest.fn(async () => 'authorized' as const);
  const integration = createConversationSummaryIntegration({
    consent: { authorize },
    dependencies: {},
    loadData: async () => {
      throw new Error('Unexpected proposal data read');
    },
    selectedAi: selected,
    registry: f.registry,
    diseaseRunner: jest.fn(),
    sendRagMessage: send,
    loadSavedVisitQuestions: jest.fn(),
  });
  const view = await render(
    <ConversationSessionsProvider
      options={{
        ...f.options,
        ...continuousSessionOption(
          selected,
          async () => f.storage,
          captureNativeConversationSelectionWitness,
        ),
        execution,
      }}
    >
      <ConversationScreen
        onSend={integration.sendRagMessage}
        onBack={jest.fn()}
        onOpenSource={jest.fn()}
      />
    </ConversationSessionsProvider>,
  );
  try {
    await submitPossibilityFixture(
      '건강 기록을 근거로 질병 가능성 보고서를 작성해 줘',
    );
    expect(await screen.findByText(answer.observations)).toBeTruthy();
    await waitFor(async () => {
      const { rows } = await f.database.execute(
        "SELECT id FROM conversation_requests WHERE status = 'completed'",
      );
      expect(rows).toHaveLength(1);
    });
    const artifacts = await f.database.execute(
      'SELECT id FROM conversation_artifacts',
    );
    expect(artifacts.rows).toHaveLength(1);
    const saved = await f.storage.read(String(artifacts.rows[0]!.id));
    expect(saved?.answer).toContain(answer.observations);
    expect(saved?.possibilityOriginal?.version).toBe(1);
    expect(proposal).toHaveBeenCalledTimes(1);
    expect(canonical.generate).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledTimes(1);
    expect(authorize).toHaveBeenCalledTimes(1);
  } finally {
    await view.unmount();
    jest.restoreAllMocks();
    f.store.dispose();
    f.close();
  }
});
