import '../../../../test-support/mocks/conversationExecution';
import {
  providerFailure,
  providerSuccess,
  type LanguageModelRequest,
  type LanguageModelResponse,
} from '@orot/model-runtime';
import {
  createMultiAgentPauseController,
  type EvidenceReference,
  type EvidenceSearchTool,
  type MultiAgentWorkflowOptions,
  type WorkflowOperationJournal,
} from '@orot/agent-runtime';
import { conversationToolIds } from '../../../conversationTools/conversationToolDeclarations';
import { createPublicWebEvidence } from '../publicWebEvidence';
import { apple } from '../testSupport/featureServiceFixtures';
import { healthContextFixture } from '../testSupport/healthContextPersistenceFixture';
import { runRagConversationTurn } from '../../../ragConversation/service';
import { fixture } from '../../../ragConversation/testSupport/conversationEnvelopeFixtures';
import {
  answer as structuredAnswer,
  singlePersonalPossibilityEvidence,
} from '../../../ragConversation/testSupport/structuredPossibilityReportFixture';
import { conversationIntentRequests } from '../conversationIntent';

jest.mock('../../../storage/secureDatabase', () =>
  require('../../../../test-support/secureDatabaseMock').sourcePresenceMock(),
);

const stubJournal = () =>
  ({
    loadOrCreate: async () => ({ status: 'ready' as const, revision: 1 }),
    begin: async () => ({ status: 'claimed' as const, claim: 'c1' }),
    complete: async () => true,
    loadPrepared: async () => undefined,
  }) as unknown as WorkflowOperationJournal;

function makeTurnOptions(
  f: Awaited<ReturnType<typeof healthContextFixture>>,
  generate: jest.Mock,
  tools: readonly EvidenceSearchTool[],
  extra?: Partial<
    import('../../../ragConversation/service').RagConversationRunOptions['workflow']
  >,
) {
  const base = fixture();
  const chunk = f.registry.toSearchChunk(f.item, 'synthetic sleep record', {
    status: 'unreviewed',
  });
  return {
    ...base.options,
    question: conversationIntentRequests.possibilities,
    entryIntent: 'possibilities' as const,
    explicitPossibilityChoice: true,
    previousMessages: [],
    loadCurrentEvidence: singlePersonalPossibilityEvidence(f.item, chunk),
    rag: { search: async () => [{ chunk, score: 1 }] as never },
    resolveLocalEvidenceIdentity: (ref: EvidenceReference) =>
      f.registry.resolve(ref),
    workflow: {
      ...base.options.workflow,
      tools,
      revalidateEvidence: async () => true,
      provider: {
        kind: apple.provider.kind,
        id: apple.provider.id,
        displayName: apple.provider.displayName,
        capabilities: {
          ...apple.provider.capabilities,
          streaming: false,
          structuredOutput: false,
          toolCalling: true,
        },
        generate,
      },
      execution: {
        ...base.options.workflow.execution,
        providerId: apple.provider.id,
        modelId: apple.modelId,
        allowedScope: {
          sourceKinds: [
            'personal_record',
            'reviewed_memory',
            'external_medical',
          ] as const,
        },
        budget: {
          ...base.options.workflow.execution.budget,
          executionLimits: 'unbounded' as const,
        },
      },
      ...extra,
    },
  };
}

const dummyLocalTool: EvidenceSearchTool = {
  id: 'local-reviewed-memory',
  description: 'Synthetic local memory search',
  sourceKind: 'reviewed_memory',
  execution: 'local_read_only',
  inputSchema: { type: 'object', properties: { query: { type: 'string' } } },
  parseInput: v => v as never,
  search: async () => ({ items: [], coverage: [], conflicts: [] }),
};

const groundedResponse = (evidenceId: string) =>
  providerSuccess<LanguageModelResponse>({
    finishReason: 'complete',
    toolCalls: [],
    text: JSON.stringify({
      type: 'result',
      value: { answerKind: 'grounded', answer: structuredAnswer },
      citations: [evidenceId],
    }),
  });

describe('Disease Possibility production fallback wiring', () => {
  afterEach(() => jest.restoreAllMocks());

  test('production runRagConversationTurn recovers from unoffered tool calls and throwing optional external tools', async () => {
    const f = await healthContextFixture();
    try {
      const grounded = groundedResponse(f.item.evidenceId);
      let s1 = 0;
      const unofferedGen = jest.fn(async (_req: LanguageModelRequest) =>
        ++s1 === 1
          ? providerSuccess<LanguageModelResponse>({
              finishReason: 'tool_calls',
              text: '',
              toolCalls: [{ id: 'c1', name: 'unoffered-tool', arguments: {} }],
            })
          : grounded,
      );
      const out1 = await runRagConversationTurn(
        makeTurnOptions(f, unofferedGen, [dummyLocalTool]),
      );
      expect(out1.status).toBe('answer');
      expect(unofferedGen).toHaveBeenCalledTimes(2);

      let s2 = 0;
      const extGen = jest.fn(async (_req: LanguageModelRequest) =>
        ++s2 === 1
          ? providerSuccess<LanguageModelResponse>({
              finishReason: 'tool_calls',
              text: '',
              toolCalls: [
                {
                  id: 'c2',
                  name: conversationToolIds.web,
                  arguments: { query: 'sleep' },
                },
              ],
            })
          : grounded,
      );
      const throwingWeb: EvidenceSearchTool = {
        id: conversationToolIds.web,
        description: 'Synthetic public web search',
        sourceKind: 'external_medical',
        execution: 'external_read_only',
        inputSchema: {
          type: 'object',
          properties: { query: { type: 'string' } },
        },
        parseInput: v => v as never,
        search: async () => {
          throw new Error('synthetic public search failure');
        },
      };
      const out2 = await runRagConversationTurn(
        makeTurnOptions(f, extGen, [throwingWeb]),
      );
      expect(out2.status).toBe('answer');
      expect(extGen).toHaveBeenCalledTimes(2);
    } finally {
      f.close();
    }
  });

  test.each(['internal_error', 'malformed_response'] as const)(
    'deferred initial public-web-search %s degrades without blocking personal-record Possibility generation',
    async errorCode => {
      const f = await healthContextFixture();
      try {
        const web = createPublicWebEvidence({
          selected: {
            provider: {
              id: 'openai',
              displayName: 'OpenAI',
              generate: jest.fn(),
              searchPublicWeb: async () =>
                providerFailure({
                  code: errorCode,
                  message: 'synthetic',
                  retryable: false,
                }),
            },
            modelId: 'gpt-4o-mini',
            recipient: 'openai',
            remoteProcessing: true,
          } as never,
          consent: {
            authorize: async () => 'authorized',
            isAuthorizationCurrent: () => true,
          },
          recoverUnavailable: true,
        });
        const generate = jest.fn(async () =>
          groundedResponse(f.item.evidenceId),
        );
        const { MemorySaver } = require('@langchain/langgraph/web') as {
          MemorySaver: new () => NonNullable<
            MultiAgentWorkflowOptions<unknown>['checkpointer']
          >;
        };
        const outcome = await runRagConversationTurn(
          makeTurnOptions(f, generate, [web!.tool], {
            checkpointer: new MemorySaver(),
            operationJournal: stubJournal(),
            initialSearch: {
              toolId: web!.tool.id,
              input: { topics: ['sleep'] },
            },
          }),
          {
            config: {
              configurable: { thread_id: `prod-fallback-${errorCode}` },
            },
            pause: createMultiAgentPauseController(),
          },
        );
        expect(outcome.status).toBe('answer');
        expect(generate).toHaveBeenCalledTimes(1);
      } finally {
        f.close();
      }
    },
  );
});
