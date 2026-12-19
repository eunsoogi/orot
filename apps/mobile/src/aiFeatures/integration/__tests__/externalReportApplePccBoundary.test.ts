import type {
  EvidenceSearchTool,
  OutboundProcessingRequest,
} from '@orot/agent-runtime';
import { analysisWorkflowBudget } from '../../../agent/evidenceWorkflowBudget';
import { ANALYSIS_RESPONSE_RESERVE } from '@orot/agent-runtime';
import { selectedTextProvider } from '../../../providers/testSupport/selectedTextProvider';
import { createDailyReportDeadlineContext } from '../dailyReportDeadline';
import { selectDailyReportFacts } from '../dailyReportModel';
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
  const receive = (request: LanguageModelRequest) => {
    expect(approved).toHaveLength(wireMaxima.length + 1);
    const wire = serializeAppleRequest(request);
    expect(wire).not.toHaveProperty('analysisOutputReserve');
    const result = replies[wireMaxima.length];
    if (!result) throw new Error('Unexpected PCC inference dispatch.');
    wireMaxima.push(wire.maxOutputTokens);
    return result;
  };
  jest
    .spyOn(bridge, 'generate')
    .mockImplementation(async request => receive(request));
  jest.spyOn(bridge, 'stream').mockImplementation(async function* (request) {
    yield { type: 'completed', response: receive(request) };
  });
  const consent = {
    authorize: async (request: OutboundProcessingRequest) => {
      expect(request.remoteProcessing).toBe(true);
      approved.push(request);
      return 'authorized' as const;
    },
  };
  return { option, approved, consent, wireMaxima };
}

test('the selected real Apple private-cloud Daily preserves its approved native writer maximum', async () => {
  const f = await privateCloudFixture([complete('{"indexes":[0]}')]);
  const selection = selectedTextProvider(
    f.option.provider,
    true,
    f.option.modelId,
  );
  const result = await selectDailyReportFacts({
    selected: { ...selection, option: f.option },
    consent: f.consent,
    runId: 'synthetic-pcc-daily-writer',
    facts: [{ role: 'evidence', text: 'Synthetic measured observation.' }],
    signal: new AbortController().signal,
    timeoutMs: null,
    deadlineContext: createDailyReportDeadlineContext(),
    revalidate: async () => true,
  });
  expect(result).toMatchObject({ status: 'selected', indexes: [0] });
  expect(f.approved.map(grant => grant.payload.maxOutputTokens)).toEqual([
    ANALYSIS_RESPONSE_RESERVE,
  ]);
  expect(f.wireMaxima).toEqual([ANALYSIS_RESPONSE_RESERVE]);
});

test('the selected real Apple private-cloud Visit preserves the cap and approval for read and report', async () => {
  const prepared = preparedContext();
  const final = successfulOutputs(
    prepared.initialEvidence,
    prepared.supplementalEvidence,
    prepared.evidence.batch,
  )[1]!;
  const f = await privateCloudFixture([
    toolReply({
      id: 'pcc-visit-read',
      name: 'visit-question-personal-record-search',
      arguments: { query: '최근 검사 결과' },
    }),
    complete(final),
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
  expect(result.status).toBe('ready');
  expect(f.approved.map(grant => grant.payload.maxOutputTokens)).toEqual([
    1024, 1024,
  ]);
  expect(f.wireMaxima).toEqual([1024, 1024]);
  expect(prepared.searchEvidence).toHaveBeenCalledTimes(1);
});

test('the selected real Apple private-cloud Disease preserves the capped version and cited report', async () => {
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
        value: { answerKind: 'grounded', answer: limitedConsultedAnswer },
        citations: [record.evidenceId],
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
