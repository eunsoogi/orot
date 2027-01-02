import type {
  EvidenceSearchTool,
  OutboundProcessingRequest,
} from '@orot/agent-runtime';
import {
  prepareSyntheticReportWire,
  expectSyntheticReportWires,
  type SyntheticReportWire,
} from '../testSupport/anthropicReportSurfaceWire';
import { analysisWorkflowBudget } from '../../../agent/evidenceWorkflowBudget';
import { runVisitQuestionWorkflow } from '../../../agent/visitQuestions/workflow';
import {
  preparedContext,
  successfulOutputs,
} from '../../../agent/visitQuestions/testSupport/workflowFixtures';
import { appDataReads } from '../../../conversationTools/appDataReads';
import { apiKeyCredentialStore } from '../../../providers/apiKey/apiKeyCredentialStore';
import { apiKeyProviderDescriptor } from '../../../providers/apiKey/apiKeyProviderRegistry';
import { loadReportApiKeyOption } from '../../../providers/apiKey/reportApiKeySelection';
import {
  syntheticAnthropicKey,
  syntheticAnthropicModel,
} from '../../../providers/apiKey/testSupport/syntheticApiHttp';
import { providerSelectionStore } from '../../../providers/selection/keychainSelectionStore';
import { runRagConversationTurn } from '../../../ragConversation/service';
import {
  limitedConsultedAnswer,
  record,
} from '../../../ragConversation/testSupport/structuredPossibilityReportFixture';
import { resolveRagModel } from '../conversationVoiceSelection';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import { requireSelectedAi, resolveSelectedAiProvider } from '../provider';
import { localData } from '../testSupport/featureServiceFixtures';

jest.mock(
  '../../../storage/deviceKeychain',
  () =>
    require('../../../../test-support/keychainMock').syntheticKeychain().module,
);
jest.mock('../../../storage/secureDatabase', () =>
  require('../../../../test-support/secureDatabaseMock').sourcePresenceMock(),
);

jest.mock('../../../providers/apiKey/nativeApiHttpStream', () =>
  require('../testSupport/anthropicReportSurfaceWire').syntheticReportStreamModule(),
);
const vendor = apiKeyProviderDescriptor('anthropic-api')!;
const modelId = 'claude-synthetic-report-surface';
const maximum = 18_765;
const details = {
  status: 200,
  json: syntheticAnthropicModel(modelId, {
    max_input_tokens: 64_000,
    max_tokens: maximum,
  }),
};
const approval = () =>
  jest.fn(async (_request: OutboundProcessingRequest) => 'authorized' as const);

beforeEach(async () => {
  await apiKeyCredentialStore(vendor).saveKey(syntheticAnthropicKey);
  await providerSelectionStore.save({ providerId: vendor.id, modelId });
});
afterEach(() => providerSelectionStore.clear());

async function selectedReport(http: SyntheticReportWire, signal?: AbortSignal) {
  return requireSelectedAi(
    await resolveSelectedAiProvider(
      {
        loadReportApiKeyOption: (descriptor, choice, options) =>
          loadReportApiKeyOption(descriptor, choice, {
            ...options,
            transport: http.transport,
          }),
      },
      undefined,
      { kind: 'report', signal },
    ),
  );
}

test('cold Visit uses one metadata GET and the existing two independently approved model requests', async () => {
  const prepared = preparedContext();
  const final = successfulOutputs(
    prepared.initialEvidence,
    prepared.supplementalEvidence,
    prepared.evidence.batch,
  )[1]!;
  const authorize = approval();
  const http = prepareSyntheticReportWire(
    details,
    {
      id: 'synthetic-read',
      name: 'local-personal-records',
      arguments: { query: '최근 합성 검사 결과' },
    },
    final,
  );
  const selected = await selectedReport(http);
  expect(authorize).not.toHaveBeenCalled();
  const result = await runVisitQuestionWorkflow({
    prepared,
    selection: selected.selection,
    providerOptions: [selected.option],
    recipient: selected.recipient,
    directOverview: true,
    confirmConsent: async request =>
      (await authorize(request)) === 'authorized',
  });
  expect(result.status).toBe('ready');
  expect(prepared.searchEvidence).toHaveBeenCalledTimes(1);
  expectSyntheticReportWires(
    http,
    authorize.mock.calls.map(([request]) => request),
    modelId,
    maximum,
  );
});

test('cold routed Disease request resolves the stock report selection and cites the actual synthetic read', async () => {
  const evidence: EvidenceSearchTool = {
    id: appDataReads.personal,
    sourceKind: 'personal_record',
    execution: 'local_read_only',
    description: 'Read a synthetic observation.',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['query'],
      properties: { query: { type: 'string' } },
    },
    parseInput: value =>
      value &&
      typeof value === 'object' &&
      'query' in value &&
      typeof value.query === 'string'
        ? { query: value.query }
        : undefined,
    search: async () => ({
      items: [record],
      conflicts: [],
      coverage: [
        {
          sourceKind: 'personal_record',
          searchedSourceIds: [record.sourceId],
          returnedCount: 1,
          resultLimit: 1,
          gaps: [],
          truncated: false,
        },
      ],
    }),
  };
  const final = JSON.stringify({
    type: 'result',
    value: {
      answerKind: 'grounded',
      supportingEvidenceIds: [record.evidenceId],
      answer: limitedConsultedAnswer,
    },
  });
  const http = prepareSyntheticReportWire(
    details,
    {
      id: 'owned-disease-read',
      name: evidence.id,
      arguments: { query: '심박수' },
    },
    final,
  );
  const authorize = approval();
  const ordinary = jest.fn(async () => {
    throw new Error('Ordinary selector must not handle this report');
  });
  const { selected } = await resolveRagModel(
    {
      consent: { authorize },
      queryConsent: { authorize: async () => 'denied' },
      externalEvidence: { search: jest.fn() },
      loadLocalData: async () => localData([]).data,
      selectedAi: ordinary,
      selectedAiForReport: signal => selectedReport(http, signal),
      registry: new LocalEvidenceReferenceRegistry(),
      ragRunner: runRagConversationTurn,
    },
    new AbortController().signal,
    {
      entry: { intent: 'possibilities', entryKey: 'synthetic-overview' },
      observer: { inputOrigin: 'shortcut' },
      hasPhoto: false,
    },
  );
  if (!selected) throw new Error('Expected routed report model');
  expect(ordinary).not.toHaveBeenCalled();
  expect(authorize).not.toHaveBeenCalled();
  const result = await runRagConversationTurn({
    question: '검진 결과와 증상을 바탕으로 질병 가능성 보고서를 작성해 줘.',
    entryIntent: 'possibilities',
    explicitPossibilityChoice: true,
    previousMessages: [],
    loadCurrentEvidence: async () => ({
      batch: { items: [], conflicts: [], coverage: [] },
      chunks: [],
    }),
    rag: { search: async () => [] },
    workflow: {
      provider: selected.provider,
      execution: {
        operationRunId: 'synthetic-selected-report-possibility',
        providerId: selected.provider.id,
        modelId: selected.modelId,
        recipient: selected.recipient,
        remoteProcessing: true,
        allowedScope: { sourceKinds: ['personal_record'] },
        budget: analysisWorkflowBudget(selected.option),
      },
      consent: { authorize },
      tools: [evidence],
      revalidateEvidence: async () => true,
    },
  });
  expect(result).toMatchObject({
    status: 'answer',
    citations: [expect.objectContaining({ evidenceId: record.evidenceId })],
  });
  expectSyntheticReportWires(
    http,
    authorize.mock.calls.map(([request]) => request),
    modelId,
    maximum,
  );
});
