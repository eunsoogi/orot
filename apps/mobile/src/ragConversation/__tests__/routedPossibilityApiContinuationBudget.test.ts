import type {
  ConsentDecision,
  EvidenceSearchTool,
  OutboundProcessingRequest,
} from '@orot/agent-runtime';
import {
  fitsAnalysisContext,
  fitsRoutedAnalysisContext,
} from '@orot/agent-runtime';
import { analysisWorkflowBudget } from '../../agent/evidenceWorkflowBudget';
import { appDataReads } from '../../conversationTools/appDataReads';
import { voiceSettingsStore } from '../../voiceSettings/voiceSettingsStore';
import { apiCredentialMutation } from '../../voiceSettings/voiceConsentIdentity';
import { createOpenAiResponsesConversationProvider } from '../../providers/openAiResponses/openAiResponsesConversationAdapter';
import type { ApiHttpStreamTransport } from '../../providers/apiKey/apiKeyProviderTypes';
import {
  streamFrame,
  streamKey,
} from '../../providers/apiKey/testSupport/syntheticApiKeyStream';
import { runRagConversationTurn } from '../service';
import type { RagConversationRunOptions } from '../service';
import {
  limitedConsultedAnswer,
  record,
} from '../testSupport/structuredPossibilityReportFixture';
jest.mock('../../storage/secureDatabase', () =>
  require('../../../test-support/secureDatabaseMock').sourcePresenceMock(),
);
const question = '검진 결과와 증상을 바탕으로 질병 가능성 보고서를 작성해 줘.';
const content =
  '현재 확인 가능한 이전 합성 관찰의 사유와 시점은 같은 자료에 기록돼 있어요. '.repeat(
    135,
  );
const recipient = 'synthetic-owned-openai-account';
const modelId = 'gpt-synthetic-response';
const largeWindow = 32_000;
const smallWindow = 5_500;
afterEach(() => jest.restoreAllMocks());
interface ContinuationCase {
  adapterWindow?: number;
  selectedWindow?: number;
  expected: 'answer' | 'consent_required' | 'budget_exceeded';
}
async function expectContinuation({
  adapterWindow,
  selectedWindow,
  expected,
}: ContinuationCase) {
  jest
    .spyOn(voiceSettingsStore, 'accountRevisionMatches')
    .mockReturnValue(true);
  jest
    .spyOn(voiceSettingsStore, 'responsesCredentials')
    .mockResolvedValue(streamKey);
  jest.spyOn(apiCredentialMutation, 'capture').mockReturnValue(() => true);
  jest.spyOn(apiCredentialMutation, 'subscribe').mockReturnValue(() => {});
  const sent: { model: string; input: Array<Record<string, unknown>> }[] = [];
  const authorize = jest.fn(
    async (_request: OutboundProcessingRequest): Promise<ConsentDecision> =>
      expected === 'consent_required' && sent.length === 1
        ? 'renewal_required'
        : 'authorized',
  );
  const transport: ApiHttpStreamTransport = async function* (wire) {
    expect(authorize).toHaveBeenCalledTimes(sent.length + 1);
    const payload = JSON.parse(wire.body!);
    sent.push(payload);
    const suffix = String(sent.length);
    const output =
      sent.length === 1
        ? [
            {
              type: 'function_call',
              status: 'completed',
              call_id: 'selected-record-call',
              name: appDataReads.personal,
              arguments: '{"query":"심박수"}',
            },
          ]
        : [
            {
              type: 'message',
              role: 'assistant',
              status: 'completed',
              content: [
                {
                  type: 'output_text',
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
          ];
    yield { type: 'open' };
    yield streamFrame({
      type: 'response.created',
      response: { id: 'synthetic-' + suffix },
    });
    yield streamFrame({
      type: 'response.completed',
      response: { id: 'synthetic-' + suffix, status: 'completed', output },
    });
    yield { type: 'end' };
  };
  const base = createOpenAiResponsesConversationProvider(
    modelId,
    7,
    transport,
  )!;

  const revalidateEvidence = jest.fn(async () => true);
  const batch = {
    items: [{ ...record, content }],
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
  };
  const read = jest.fn(async () => batch);
  const tool: EvidenceSearchTool = {
    id: appDataReads.personal,
    sourceKind: 'personal_record',
    execution: 'local_read_only',
    description: 'Read the exact current owned record requested by the report.',
    inputSchema: {
      type: 'object',
      properties: { query: { type: 'string' } },
      required: ['query'],
      additionalProperties: false,
    },
    parseInput: input =>
      input &&
      typeof input === 'object' &&
      'query' in input &&
      typeof input.query === 'string'
        ? { query: input.query }
        : undefined,
    search: read,
  };
  const options: RagConversationRunOptions = {
    question,
    entryIntent: 'possibilities',
    explicitPossibilityChoice: true,
    previousMessages: [],
    loadCurrentEvidence: async () => ({
      batch: { items: [], coverage: [], conflicts: [] },
      chunks: [],
    }),
    rag: { search: jest.fn(async () => []) },
    workflow: {
      provider:
        adapterWindow === undefined
          ? base
          : {
              ...base,
              capabilities: {
                ...base.capabilities,
                contextWindowTokens: adapterWindow,
              },
            },
      execution: {
        operationRunId: 'synthetic-api-report-capacity',
        providerId: base.id,
        modelId,
        recipient,
        remoteProcessing: true,
        allowedScope: { sourceKinds: ['personal_record'] },
        budget: analysisWorkflowBudget({ contextWindowTokens: selectedWindow }),
      },
      consent: { authorize },
      tools: [tool],
      revalidateEvidence,
    },
  };
  const outcome = await runRagConversationTurn(options);
  expect(read).toHaveBeenCalledTimes(1);
  if (expected !== 'answer') {
    expect(outcome).toMatchObject({ status: 'failure', kind: expected });
    expect(sent).toHaveLength(1);
    expect(authorize).toHaveBeenCalledTimes(
      expected === 'consent_required' ? 2 : 1,
    );
    return;
  }
  expect(sent).toHaveLength(2);
  expect(authorize).toHaveBeenCalledTimes(2);
  expect(revalidateEvidence).toHaveBeenCalled();
  expect(sent.map(payload => payload.model)).toEqual([modelId, modelId]);
  for (const [request] of authorize.mock.calls)
    expect(request).toMatchObject({
      providerId: base.id,
      modelId,
      recipient,
      remoteProcessing: true,
      allowedScope: { sourceKinds: ['personal_record'] },
    });
  const accepted = authorize.mock.calls[1]![0].payload;
  expect(sent[1]?.input).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        type: 'function_call',
        call_id: 'selected-record-call',
      }),
      expect.objectContaining({
        type: 'function_call_output',
        call_id: 'selected-record-call',
        output: expect.stringContaining(record.evidenceId),
      }),
    ]),
  );
  expect(fitsAnalysisContext(accepted)).toBe(false);
  expect(
    fitsRoutedAnalysisContext(accepted, true, adapterWindow, selectedWindow),
  ).toBe(true);
  expect(outcome).toMatchObject({
    status: 'answer',
    citations: [expect.objectContaining({ evidenceId: record.evidenceId })],
  });
}
const cases = [
  ['adapter default', undefined, undefined, 'answer'],
  ['declared remote windows', largeWindow, largeWindow, 'answer'],
  ['smaller adapter window', smallWindow, largeWindow, 'budget_exceeded'],
  ['smaller selected window', largeWindow, smallWindow, 'budget_exceeded'],
  [
    'expired per-request approval',
    largeWindow,
    largeWindow,
    'consent_required',
  ],
] as const;
test.each(cases)(
  'uses routed API continuation capacity: %s',
  (_, adapterWindow, selectedWindow, expected) =>
    expectContinuation({ adapterWindow, selectedWindow, expected }),
);
