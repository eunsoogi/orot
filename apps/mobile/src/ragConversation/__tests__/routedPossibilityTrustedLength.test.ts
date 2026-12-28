import type { EvidenceSearchTool } from '@orot/agent-runtime';
import { analysisWorkflowBudget } from '../../agent/evidenceWorkflowBudget';
import { appDataReads } from '../../conversationTools/appDataReads';
import { createApiKeyLanguageModelProvider } from '../../providers/apiKey/apiKeyLanguageModelProvider';
import { apiKeyProviderDescriptor } from '../../providers/apiKey/apiKeyProviderRegistry';
import {
  streamFrame,
  streamKey,
  toolReply,
} from '../../providers/apiKey/testSupport/syntheticApiKeyStream';
import { streamFromReplies } from '../../providers/apiKey/testSupport/streamFromReplies';
import { createOpenAiResponsesConversationProvider } from '../../providers/openAiResponses/openAiResponsesConversationAdapter';
import { voiceSettingsStore } from '../../voiceSettings/voiceSettingsStore';
import { apiCredentialMutation } from '../../voiceSettings/voiceConsentIdentity';
import { runRagConversationTurn } from '../service';
import {
  limitedConsultedAnswer,
  record,
  syntheticClaudeContextCatalog,
} from '../testSupport/structuredPossibilityReportFixture';
jest.mock('../../storage/secureDatabase', () =>
  require('../../../test-support/secureDatabaseMock').sourcePresenceMock(),
);
afterEach(() => jest.restoreAllMocks());
test.each([
  'complete',
  'complete-with-echo',
  'partial-echo',
  'extra-field-with-echo',
  'length',
  'unrelated-terminal',
  'refusal',
  'explicit-context',
] as const)(
  'does not treat a %s Disease terminal as usable unless complete',
  async mode => {
    jest
      .spyOn(voiceSettingsStore, 'accountRevisionMatches')
      .mockReturnValue(true);
    jest
      .spyOn(voiceSettingsStore, 'responsesCredentials')
      .mockResolvedValue(streamKey);
    jest.spyOn(apiCredentialMutation, 'capture').mockReturnValue(() => true);
    jest.spyOn(apiCredentialMutation, 'subscribe').mockReturnValue(() => {});
    const authorize = jest.fn(async () => 'authorized' as const);
    const read = jest.fn(async () => ({
      items: [record],
      conflicts: [],
      coverage: [
        {
          sourceKind: 'personal_record' as const,
          searchedSourceIds: [record.sourceId],
          returnedCount: 1,
          resultLimit: 1,
          gaps: [],
          truncated: false,
        },
      ],
    }));
    const tool: EvidenceSearchTool = {
      id: appDataReads.personal,
      sourceKind: 'personal_record',
      execution: 'local_read_only',
      description: 'Read exactly the current selected synthetic record.',
      inputSchema: {
        type: 'object',
        properties: { query: { type: 'string' } },
        required: ['query'],
        additionalProperties: false,
      },
      parseInput: x =>
        x &&
        typeof x === 'object' &&
        'query' in x &&
        typeof x.query === 'string'
          ? { query: x.query }
          : undefined,
      search: read,
    };
    let sends = 0;
    const modelId =
      mode === 'explicit-context'
        ? 'claude-synthetic-context'
        : 'gpt-synthetic-response';
    const provider =
      mode === 'explicit-context'
        ? createApiKeyLanguageModelProvider({
            descriptor: apiKeyProviderDescriptor('anthropic-api')!,
            modelId,
            modelDisplayName: 'Synthetic context terminal',
            ...syntheticClaudeContextCatalog(modelId),
            requestKey: async () => streamKey,
            streamTransport: streamFromReplies(async () => {
              expect(authorize).toHaveBeenCalledTimes(sends + 1);
              return {
                status: 200,
                json:
                  ++sends === 1
                    ? toolReply('anthropic-api', {
                        id: 'synthetic-read',
                        name: tool.id,
                        arguments: { query: '심박수' },
                      }).json
                    : {
                        type: 'message',
                        stop_reason: 'model_context_window_exceeded',
                        content: [
                          {
                            type: 'text',
                            text: JSON.stringify({
                              type: 'result',
                              value: {
                                answerKind: 'grounded',
                                answer: limitedConsultedAnswer,
                                supportingEvidenceIds: [record.evidenceId],
                              },
                            }),
                          },
                        ],
                      },
              };
            }),
          })
        : createOpenAiResponsesConversationProvider(
            modelId,
            7,
            async function* () {
              expect(authorize).toHaveBeenCalledTimes(sends + 1);
              const call = ++sends;
              const id = 'synthetic-possibility-' + call;
              const limited =
                call >= 2 &&
                (mode === 'length' || mode === 'unrelated-terminal');
              const content =
                mode === 'refusal'
                  ? [
                      {
                        type: 'refusal',
                        refusal: 'Synthetic explicit provider refusal.',
                      },
                    ]
                  : [
                      {
                        type: 'output_text',
                        text: JSON.stringify({
                          type: 'result',
                          value: {
                            answerKind: 'grounded',
                            answer: limitedConsultedAnswer,
                            ...(mode === 'complete-with-echo' ||
                            mode === 'extra-field-with-echo'
                              ? { completion: 'complete' }
                              : mode === 'partial-echo'
                                ? { completion: 'partial' }
                                : {}),
                            ...(mode === 'extra-field-with-echo'
                              ? { unsupported: true }
                              : {}),
                            supportingEvidenceIds: [record.evidenceId],
                          },
                        }),
                      },
                    ];
              const output =
                call === 1
                  ? [
                      {
                        type: 'function_call',
                        status: 'completed',
                        call_id: 'synthetic-read',
                        name: tool.id,
                        arguments: '{"query":"심박수"}',
                      },
                    ]
                  : [
                      {
                        type: 'message',
                        role: 'assistant',
                        status: 'completed',
                        phase: 'final_answer',
                        content,
                      },
                    ];
              yield { type: 'open' };
              yield streamFrame({ type: 'response.created', response: { id } });
              yield streamFrame({
                type: limited ? 'response.incomplete' : 'response.completed',
                response: {
                  id:
                    mode === 'unrelated-terminal' && call >= 2
                      ? 'different-request'
                      : id,
                  status: limited ? 'incomplete' : 'completed',
                  output,
                  ...(limited
                    ? { incomplete_details: { reason: 'max_output_tokens' } }
                    : {}),
                },
              });
              yield { type: 'end' };
            },
          )!;
    const result = await runRagConversationTurn({
      question: '검진 결과와 증상을 바탕으로 질병 가능성 보고서를 작성해 줘.',
      entryIntent: 'possibilities',
      explicitPossibilityChoice: true,
      previousMessages: [],
      loadCurrentEvidence: async () => ({
        batch: { items: [], coverage: [], conflicts: [] },
        chunks: [],
      }),
      rag: { search: jest.fn(async () => []) },
      workflow: {
        provider,
        execution: {
          operationRunId: 'synthetic-possibility-limit',
          providerId: provider.id,
          modelId,
          recipient: 'synthetic-selected-owner',
          remoteProcessing: true,
          allowedScope: { sourceKinds: ['personal_record'] },
          budget: analysisWorkflowBudget({ contextWindowTokens: 32000 }),
        },
        consent: { authorize },
        tools: [tool],
        revalidateEvidence: async () => true,
      },
    });
    expect(sends).toBe(mode === 'length' ? 3 : 2);
    expect(authorize).toHaveBeenCalledTimes(sends);
    expect(read).toHaveBeenCalledTimes(1);
    const failureKind: Record<string, string> = {
      length: 'provider_output_length',
      refusal: 'provider_refused',
      'explicit-context': 'provider_context_limit',
    };
    if (['complete', 'complete-with-echo', 'partial-echo'].includes(mode))
      expect(result).toMatchObject({
        status: 'answer',
        citations: [expect.objectContaining({ evidenceId: record.evidenceId })],
        ...(mode === 'partial-echo' && { possibilityPartial: true }),
      });
    else
      expect(result).toEqual({
        status: 'failure',
        kind: failureKind[mode] ?? 'provider_response_malformed',
      });
  },
);
