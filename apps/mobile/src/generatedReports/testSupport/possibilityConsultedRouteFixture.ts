import type { EvidenceSearchTool } from '@orot/agent-runtime';
import {
  providerFailure,
  providerSuccess,
  type JsonObject,
} from '@orot/model-runtime';
import { analysisWorkflowBudget } from '../../agent/evidenceWorkflowBudget';
import { createConversationRetentionBridge } from '../../aiFeatures/integration/conversationRetentionBridge';
import { ownsCanonicalHealthPromptEvidence } from '../../aiFeatures/integration/healthContextEvidence';
import { createConversationTurnRetention } from '../../ragConversation/conversationTurnRetention';
import { optInStagedConsultedPossibility } from '../../ragConversation/routedPossibilityVersions';
import { fixture as conversationPorts } from '../../ragConversation/testSupport/conversationEnvelopeFixtures';
import {
  answer,
  input,
} from '../../ragConversation/testSupport/structuredPossibilityReportFixture';
import {
  consultedOptionalDocument,
  consultedRankedPrior,
} from './consultedReportOptionalDocument';
import { createNativeProtectedDataWitness } from '../../storage/nativeProtectedData';
import { guardedNativeDatabase } from '../../storage/protectedReadEpoch';
import {
  isCurrentLocalAgentMemoryDatabase,
  openLocalStorage,
} from '../../storage/secureDatabase';
import { openLocalConversationArchiveDatabase } from '../../storage/secureConversationArchiveDatabase';
import {
  date,
  setup,
} from '../../storage/testSupport/conversationHistoryDisplayFixture';

const report = { type: 'result', value: { answerKind: 'grounded', ...answer } };
const reply = (value: JsonObject) =>
  providerSuccess({
    text: JSON.stringify(value),
    structuredOutput: value,
    finishReason: 'complete' as const,
    toolCalls: [],
  });

export async function preparedConsultedRoute(
  mode:
    | 'complete'
    | 'one-correction'
    | 'typed-refusal'
    | 'foreign-tool-receipt'
    | 'pruned-document'
    | 'disclosed-document',
) {
  const f = await setup();
  const { counter, document } = await consultedOptionalDocument(
    f,
    mode === 'pruned-document' || mode === 'disclosed-document',
    mode === 'pruned-document',
  );
  const { prior, hit } = await consultedRankedPrior(f);
  const stock = conversationPorts();
  const controller = new AbortController();
  const { signal } = controller;
  const database = guardedNativeDatabase(f.db);
  const owner = (candidate: typeof database) => candidate === database;
  jest.mocked(isCurrentLocalAgentMemoryDatabase).mockImplementation(owner);
  jest.mocked(openLocalStorage).mockResolvedValue(f.repository);
  jest.mocked(openLocalConversationArchiveDatabase).mockResolvedValue(database);
  jest.mocked(createNativeProtectedDataWitness).mockReturnValue({
    isForeground: () => true,
    confirmAvailable: async () => !signal.aborted,
    readAvailability: async () => !signal.aborted,
    subscribeToLoss: () => () => {},
  });
  const coverage = [
    {
      sourceKind: 'personal_record' as const,
      searchedSourceIds: [f.item.sourceId],
      gaps: [],
      truncated: false,
      resultLimit: 1,
      returnedCount: 1,
    },
  ];
  const search = jest.fn(async () => ({
    items: [f.item],
    coverage,
    conflicts: [],
  }));
  const tool: EvidenceSearchTool = {
    id: 'local-health-context',
    sourceKind: 'personal_record',
    execution: 'local_read_only',
    description:
      'Read the actual synthetic HealthKit observation from test SQLite.',
    inputSchema: {
      type: 'object',
      properties: {},
      additionalProperties: false,
    },
    parseInput: () => ({}),
    search,
  };
  stock.generate
    .mockReset()
    .mockResolvedValueOnce(reply({ tool: tool.id }))
    .mockResolvedValueOnce(
      providerSuccess({
        text: '',
        toolCalls: [
          { id: 'verified-record-read', name: tool.id, arguments: {} },
        ],
        finishReason: 'tool_calls',
      }),
    );
  if (document) {
    const name = document.tool.id;
    stock.generate
      .mockResolvedValueOnce(reply({ tool: name }))
      .mockResolvedValueOnce(
        providerSuccess({
          text: '',
          toolCalls: [
            {
              id: 'actual-optional-document',
              name,
              arguments: { query: '합성 검진' },
            },
          ],
          finishReason: 'tool_calls',
        }),
      );
  }
  stock.generate.mockResolvedValueOnce(
    reply({ decision: 'ready_to_finalize' }),
  );
  if (mode === 'typed-refusal') {
    stock.generate.mockResolvedValueOnce(
      providerFailure({
        code: 'safety_refusal',
        message: 'Synthetic typed refusal.',
        retryable: false,
      }),
    );
  } else {
    if (mode === 'one-correction')
      stock.generate.mockResolvedValueOnce(
        reply({
          type: 'result',
          value: {
            answerKind: 'grounded',
            observations: answer.observations,
          },
        }),
      );
    stock.generate.mockResolvedValueOnce(reply(report));
  }
  const turnId = 'consulted-exact-' + mode;
  const entryContext = {
    intent: 'possibilities' as const,
    entryKey: turnId,
    typedPossibilityReport: true as const,
  };
  const retention = createConversationTurnRetention({
    storage: f.storage,
    sessionId: 'selected',
    turnId,
    createdAt: date,
  });
  const bridge = createConversationRetentionBridge({
    entryContext,
    question: input.request,
    registry: f.registry,
    providerId: 'sample',
    modelId: 'sample',
    signal,
    observer: { onRetentionCandidate: retention.save },
  });
  const selectedBudget = analysisWorkflowBudget({
    contextWindowTokens: 8192,
    nativeContextAdmission: true,
  });
  const options = optInStagedConsultedPossibility({
    ...stock.options,
    question: input.request,
    entryIntent: 'possibilities' as const,
    explicitPossibilityChoice: true,
    previousMessages: [
      { role: 'user' as const, content: 'stale-consulted-question' },
    ],
    validatedPriorTurns: [
      { question: 'stale-consulted-question', answer: 'stale-answer' },
    ],
    priorDialogueSummary: 'stale-consulted-summary',
    priorDialogueOmitted: true,
    conversationPhotoContext: ['stale-consulted-photo'],
    loadCurrentEvidence: async () => ({
      batch: {
        items: [prior],
        coverage: [{ ...coverage[0]!, searchedSourceIds: [prior.sourceId] }],
        conflicts: [],
      },
      chunks: [hit],
    }),
    rag: {
      search: async () => [
        { chunk: hit, score: 1, lexicalRank: 1, vectorRank: null },
      ],
    },
    resolveLocalEvidenceIdentity: f.registry.resolve.bind(f.registry),
    proveCanonicalHealthPromptEvidence: (item: typeof f.item) =>
      mode !== 'foreign-tool-receipt' &&
      ownsCanonicalHealthPromptEvidence(f.registry, item),
    proveCanonicalDocumentPromptEvidence: document?.owns,
    onValidatedEvidence: bridge.onValidatedEvidence,
    workflow: {
      ...stock.options.workflow,
      execution: {
        ...stock.options.workflow.execution,
        allowedScope: { sourceKinds: ['personal_record' as const] },
        budget: selectedBudget,
      },
      provider: {
        ...stock.options.workflow.provider,
        contextTokenCounter: counter,
        capabilities: {
          ...stock.options.workflow.provider.capabilities,
          contextWindowTokens: 8192,
          structuredOutput: true,
          toolCalling: true,
          requestControls: ['maxOutputTokens' as const],
        },
      },
      tools: document ? [tool, document.tool] : [tool],
      revalidateEvidence: f.registry.revalidateEvidence.bind(f.registry),
    },
  });
  return {
    f,
    prior,
    document,
    stock,
    controller,
    signal,
    database,
    owner,
    search,
    turnId,
    retention,
    bridge,
    options,
  };
}
