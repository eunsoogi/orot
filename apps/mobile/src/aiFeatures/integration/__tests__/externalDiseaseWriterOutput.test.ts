import type { EvidenceSearchTool } from '@orot/agent-runtime';
import { buildTaskRequest } from '../../../../../../packages/agent-runtime/src/multiAgent/requests';
import { freshPossibilityMeasuredEvidenceTask } from '../../../ragConversation/freshConversationTask';
import {
  freshRoutedPossibilityVersion,
  routedPossibilityTaskVersion,
  withRoutedPossibilityAnalysisTask,
} from '../../../ragConversation/compactRoutedPossibilityPrompt';
import {
  ANALYSIS_RESPONSE_RESERVE,
  DEFAULT_MULTI_AGENT_BUDGET,
} from '@orot/agent-runtime';
import { analysisWorkflowBudget } from '../../../agent/evidenceWorkflowBudget';
import { appDataReads } from '../../../conversationTools/appDataReads';
import {
  externalReportTransport,
  externalReportVendors,
  syntheticClaudeMaximum,
  syntheticLongReport,
  syntheticReportAuthorization,
  expectReportStagesUsingProviderDefault,
} from '../../../providers/testSupport/externalReportWriterTransport';
import { runRagConversationTurn } from '../../../ragConversation/service';
import {
  input,
  limitedConsultedAnswer,
  record,
} from '../../../ragConversation/testSupport/structuredPossibilityReportFixture';

jest.mock('../../../storage/secureDatabase', () =>
  require('../../../../test-support/secureDatabaseMock').sourcePresenceMock(),
);
afterEach(() => jest.restoreAllMocks());

describe.each(externalReportVendors)('%s stock external writer', vendor => {
  test.each([false, true])(
    'Disease uses the selected provider default while preserving automatic reads and bounded correction (%s)',
    async closedCorrection => {
      const search = jest.fn(async () => ({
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
      const read: EvidenceSearchTool = {
        id: appDataReads.personal,
        sourceKind: 'personal_record',
        execution: 'local_read_only',
        description: 'Read the current synthetic measured observation.',
        inputSchema: {
          type: 'object',
          properties: { query: { type: 'string' } },
          required: ['query'],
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
      const envelope = JSON.stringify({
        type: 'result',
        value: {
          answerKind: 'grounded',
          supportingEvidenceIds: [record.evidenceId],
          answer: {
            ...limitedConsultedAnswer,
            unknowns: limitedConsultedAnswer.unknowns.repeat(25),
          },
        },
      });
      const { provider, modelId, observations } = externalReportTransport(
        vendor,
        [
          {
            tool: {
              name: read.id,
              id: 'owned-disease-read',
              arguments: { query: '심박수' },
            },
            omitsTerminalStatus: !closedCorrection,
          },
          {
            text: closedCorrection
              ? JSON.stringify({
                  ...JSON.parse(envelope),
                  value: {
                    answerKind: 'grounded',
                    supportingEvidenceIds: [record.evidenceId],
                    answer: {
                      ...limitedConsultedAnswer,
                      observations:
                        '내부 식별자 ' + record.evidenceId + '를 보세요.',
                    },
                  },
                })
              : envelope,
            units: closedCorrection ? 100 : syntheticLongReport(envelope).units,
          },
          ...(closedCorrection ? [syntheticLongReport(envelope)] : []),
        ],
      );
      const outbound = syntheticReportAuthorization();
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
            operationRunId: 'exact-writer-possibility',
            providerId: provider.id,
            modelId,
            recipient: 'synthetic-selected-owner',
            remoteProcessing: true,
            allowedScope: { sourceKinds: ['personal_record'] },
            budget: {
              ...analysisWorkflowBudget({
                contextWindowTokens:
                  vendor === 'anthropic-api' ? syntheticClaudeMaximum : 32000,
              }),
              maxOutputTokens: 768,
            },
          },
          consent: { authorize: outbound.authorize },
          tools: [read],
          revalidateEvidence: async () => true,
        },
      });
      expectReportStagesUsingProviderDefault({
        vendor,
        observations,
        authorized: outbound.authorized,
        phases: [
          { offered: 1 },
          { offered: 1 },
          ...(closedCorrection ? [{ offered: 0 }] : []),
        ],
      });
      expect(search).toHaveBeenCalledTimes(1);
      expect(result).toMatchObject({
        status: 'answer',
        citations: [expect.objectContaining({ evidenceId: record.evidenceId })],
      });
    },
  );
});

test('ordinary finite external response still transmits its existing maximum', async () => {
  const text = JSON.stringify({
    type: 'result',
    value: {
      answerKind: 'conversation',
      answer: 'Synthetic ordinary response.',
    },
    citations: [],
  });
  const { provider, modelId, observations } = externalReportTransport(
    'anthropic-api',
    [{ text, units: 100 }],
  );
  const outbound = syntheticReportAuthorization();
  await runRagConversationTurn({
    question: '안녕하세요.',
    previousMessages: [],
    loadCurrentEvidence: async () => ({
      batch: { items: [], conflicts: [], coverage: [] },
      chunks: [],
    }),
    rag: { search: jest.fn(async () => []) },
    workflow: {
      provider,
      execution: {
        operationRunId: 'exact-non-report-finite',
        providerId: provider.id,
        modelId,
        recipient: 'synthetic-selected-owner',
        remoteProcessing: true,
        allowedScope: { sourceKinds: ['personal_record'] },
        budget: {
          ...DEFAULT_MULTI_AGENT_BUDGET,
          maxOutputTokens: ANALYSIS_RESPONSE_RESERVE,
        },
      },
      consent: { authorize: outbound.authorize },
      tools: [],
      revalidateEvidence: async () => true,
    },
  });
  expect(outbound.authorized).toHaveLength(1);
  expect(observations).toEqual([
    { max: ANALYSIS_RESPONSE_RESERVE, limited: false },
  ]);
});

test('the recorded capped Disease version and the new version share the same stock task request', async () => {
  const budget = analysisWorkflowBudget({ contextWindowTokens: 32000 });
  const old = withRoutedPossibilityAnalysisTask(
    freshPossibilityMeasuredEvidenceTask,
    input,
    budget,
    freshRoutedPossibilityVersion('80'),
  );
  const currentVersion = routedPossibilityTaskVersion(
    '80-provider-report-output',
  );
  expect(currentVersion).toBeDefined();
  const current = withRoutedPossibilityAnalysisTask(
    freshPossibilityMeasuredEvidenceTask,
    input,
    budget,
    currentVersion,
  );
  expect(current.taskVersion).not.toBe(old.taskVersion);
  expect(old.providerDefaultReportOutput).toBeUndefined();
  expect(current.providerDefaultReportOutput).toBe(true);
  const { provider } = externalReportTransport('anthropic-api', []);
  const wire = await buildTaskRequest(provider, old, input, budget);
  expect(wire).toMatchObject({
    status: 'ready',
    request: { maxOutputTokens: 1024 },
  });
  expect(await buildTaskRequest(provider, current, input, budget)).toEqual(
    wire,
  );
  expect(current.omitRejectedResponseForInvalidResult).toBeDefined();
});
