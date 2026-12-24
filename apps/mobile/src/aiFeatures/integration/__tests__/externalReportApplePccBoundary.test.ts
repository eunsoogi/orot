import type {
  EvidenceSearchTool,
  OutboundProcessingRequest,
} from '@orot/agent-runtime';
import { analysisWorkflowBudget } from '../../../agent/evidenceWorkflowBudget';
import { selectedTextProvider } from '../../../providers/testSupport/selectedTextProvider';
import { runDailyGraphFixture } from '../testSupport/runDailyGraphFixture';
import { dailyTestConsent } from '../testSupport/dailyTestConsent';
import { runVisitQuestionWorkflow } from '../../../agent/visitQuestions/workflow';
import {
  preparedContext,
  successfulOutputs,
} from '../../../agent/visitQuestions/testSupport/workflowFixtures';
import { appDataReads } from '../../../conversationTools/appDataReads';
import { applePrivateCloudComputeNativeBridge } from '../../../providers/apple/nativeBridge';
import { serializeAppleRequest } from '../../../providers/apple/serializeRequest';
import { loadPrivateCloudComputeOption } from '../../../providers/selection/privateCloudCompute';
import { freshRoutedPossibilityVersion } from '../../../ragConversation/compactRoutedPossibilityPrompt';
import { routedPortableAliasCorrectionVersion } from '../../../ragConversation/routedPossibilityExperimentOwners';
import {
  runRagConversationTurn,
  type RagConversationRunOptions,
} from '../../../ragConversation/service';
import {
  limitedConsultedAnswer,
  record,
} from '../../../ragConversation/testSupport/structuredPossibilityReportFixture';
import type {
  LanguageModelRequest,
  LanguageModelResponse,
  ToolCall,
} from '@orot/model-runtime';

jest.mock('../../../storage/secureDatabase', () =>
  require('../../../../test-support/secureDatabaseMock').sourcePresenceMock(),
);

afterEach(() => jest.restoreAllMocks());

const toolReply = (call: ToolCall): LanguageModelResponse => ({
  text: '',
  toolCalls: [call],
  finishReason: 'tool_calls',
});
const complete = (text: string): LanguageModelResponse => ({
  text,
  toolCalls: [],
  finishReason: 'complete',
});

async function privateCloudFixture(replies: readonly LanguageModelResponse[]) {
  const bridge = applePrivateCloudComputeNativeBridge;
  jest
    .spyOn(bridge, 'getAvailability')
    .mockResolvedValue({ status: 'available' });
  const option = await loadPrivateCloudComputeOption();
  expect(option.privacyBoundary).toBe('selected-context-remote');
  const approved: OutboundProcessingRequest[] = [];
  const wireMaxima: Array<number | undefined> = [];
  const wires: ReturnType<typeof serializeAppleRequest>[] = [];
  const receive = (request: LanguageModelRequest) => {
    expect(approved).toHaveLength(wireMaxima.length + 1);
    const wire = serializeAppleRequest(request);
    expect(wire).not.toHaveProperty('analysisOutputReserve');
    const result = replies[wireMaxima.length];
    if (!result) throw new Error('Unexpected PCC inference dispatch.');
    wireMaxima.push(wire.maxOutputTokens);
    wires.push(wire);
    return result;
  };
  jest
    .spyOn(bridge, 'generate')
    .mockImplementation(async request => receive(request));
  jest.spyOn(bridge, 'stream').mockImplementation(async function* (request) {
    yield { type: 'completed', response: receive(request) };
  });
  const consent = dailyTestConsent(
    async (request: OutboundProcessingRequest) => {
      expect(request.remoteProcessing).toBe(true);
      approved.push(request);
      return 'authorized' as const;
    },
  );
  return { option, approved, consent, wireMaxima, wires };
}

test('the selected real Apple private-cloud Daily authorizes the actual SDK-default writer', async () => {
  const f = await privateCloudFixture([
    complete('{"type":"result","value":{"indexes":[0]}}'),
  ]);
  const selection = selectedTextProvider(
    f.option.provider,
    true,
    f.option.modelId,
  );
  const result = await runDailyGraphFixture({
    selected: { ...selection, option: f.option },
    consent: f.consent,
    facts: [{ role: 'evidence', text: 'Synthetic measured observation.' }],
    signal: new AbortController().signal,
    revalidate: async () => true,
  });
  expect(result).toMatchObject({ status: 'result', value: { indexes: [0] } });
  expect(f.approved.map(grant => grant.payload.maxOutputTokens)).toEqual([
    undefined,
  ]);
  expect(f.wireMaxima).toEqual([undefined]);
});

test('stock PCC Visit authorizes SDK-default read and binds sources without a repeat', async () => {
  const prepared = preparedContext();
  const final = successfulOutputs(
    prepared.initialEvidence,
    prepared.supplementalEvidence,
    prepared.evidence.batch,
  )[1]!;
  const { value } = JSON.parse(final) as { value: unknown };
  const f = await privateCloudFixture([
    toolReply({
      id: 'pcc-visit-read',
      name: 'local-personal-records',
      arguments: { query: '최근 검사 결과' },
    }),
    complete(JSON.stringify({ type: 'result', value })),
  ]);
  const selection = {
    providerId: f.option.provider.id,
    modelId: f.option.modelId,
  };
  const result = await runVisitQuestionWorkflow({
    prepared,
    selection,
    providerOptions: [f.option],
    recipient: 'synthetic-pcc-owner',
    consent: f.consent,
    directOverview: true,
  });
  const { instructions, nativeResponseSchema: schema } = f.wires.at(-1)!;
  expect(
    schema?.kind === 'object' && schema.properties.map(field => field.name),
  ).toEqual(['type', 'value']);
  expect(instructions).not.toMatch(
    /citations contain|citations=\[\]|value,citations/i,
  );
  if (result.status !== 'ready') throw new Error(result.status);
  expect(
    result.questions[0]?.citations.map(citation => citation.evidenceId),
  ).toEqual([prepared.supplementalEvidence.evidenceId]);
  expect(f.approved.map(grant => grant.payload.maxOutputTokens)).toEqual([
    undefined,
    undefined,
  ]);
  expect(f.wireMaxima).toEqual([undefined, undefined]);
  expect(prepared.searchEvidence).toHaveBeenCalledTimes(1);
});

test('an unbound native Disease request retains its previous maximum and cited report', async () => {
  const search = jest.fn(async () => ({
    items: [record],
    conflicts: [],
    coverage: [
      {
        sourceKind: 'personal_record' as const,
        searchedSourceIds: [record.sourceId],
        gaps: [],
        returnedCount: 1,
        resultLimit: 1,
        truncated: false,
      },
    ],
  }));
  const read: EvidenceSearchTool = {
    id: appDataReads.personal,
    sourceKind: 'personal_record',
    execution: 'local_read_only',
    description: 'Read the selected synthetic observation.',
    inputSchema: {
      type: 'object',
      required: ['query'],
      properties: { query: { type: 'string' } },
      additionalProperties: false,
    },
    parseInput(value) {
      return value &&
        typeof value === 'object' &&
        'query' in value &&
        typeof value.query === 'string'
        ? { query: value.query }
        : undefined;
    },
    search,
  };
  const f = await privateCloudFixture([
    toolReply({
      id: 'pcc-disease-read',
      name: read.id,
      arguments: { query: '심박수' },
    }),
    complete(
      JSON.stringify({
        type: 'result',
        value: {
          answerKind: 'grounded',
          answer: limitedConsultedAnswer,
          supportingEvidenceIds: [record.evidenceId],
        },
      }),
    ),
  ]);
  const options: RagConversationRunOptions = {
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
      provider: f.option.provider,
      execution: {
        providerId: f.option.provider.id,
        modelId: f.option.modelId,
        operationRunId: 'synthetic-pcc-disease',
        recipient: 'synthetic-pcc-owner',
        remoteProcessing: true,
        allowedScope: { sourceKinds: ['personal_record'] },
        budget: { ...analysisWorkflowBudget({}), maxOutputTokens: 768 },
      },
      consent: f.consent,
      tools: [read],
      revalidateEvidence: async () => true,
    },
  };
  const version = freshRoutedPossibilityVersion('80', options);
  const result = await runRagConversationTurn(options);
  expect(result).toMatchObject({
    status: 'answer',
    citations: [expect.objectContaining({ evidenceId: record.evidenceId })],
  });
  expect(version).toBe(routedPortableAliasCorrectionVersion);
  expect(f.approved.map(grant => grant.payload.maxOutputTokens)).toEqual([
    768, 768,
  ]);
  expect(f.wireMaxima).toEqual([768, 768]);
  expect(search).toHaveBeenCalledTimes(1);
});
