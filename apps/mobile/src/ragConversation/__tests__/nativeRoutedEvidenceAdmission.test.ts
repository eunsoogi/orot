import {
  fitsAnalysisContext,
  runMultiAgentWorkflow,
  type EvidenceItem,
  type TaskResponderContract,
} from '@orot/agent-runtime';
import {
  providerSuccess,
  type LanguageModelProvider,
  type LanguageModelRequest,
} from '@orot/model-runtime';
import * as analysis from '../../../../../packages/agent-runtime/src/multiAgent/analysisContextBudget';
import { fitsSelectedAnalysisContext } from '../../../../../packages/agent-runtime/src/multiAgent/nativeContextTokens';
import { buildTaskRequest } from '../../../../../packages/agent-runtime/src/multiAgent/requests';
import { analysisWorkflowBudget } from '../../agent/evidenceWorkflowBudget';
import { applePrivateCloudComputeProvider } from '../../providers/apple';
import { appleRequestPieces } from '../../providers/apple/contextTokenCounter';
import { nativeLikeTokenCounter } from '../../providers/apple/testSupport/nativeLikeTokenCounter';
import {
  routedStagedNativeVersion,
  withRoutedPossibilityAnalysisTask,
} from '../compactRoutedPossibilityPrompt';

const budget = analysisWorkflowBudget({
  contextWindowTokens: 8192,
  nativeContextAdmission: true,
});
const context = { intent: 'possibilities', explicitPossibilityChoice: true };
const scope = { sourceKinds: ['personal_record' as const] };
const request = '질병 가능성 보고서를 작성해 줘';
const base: TaskResponderContract = {
  taskType: 'report',
  taskVersion: '77',
  systemPrompt: 'Write a source-bound report.',
  resultSchema: { type: 'object' },
  nativeToolResultMode: 'evidence_references',
  createMessages(input) {
    return [
      {
        role: 'user',
        content: JSON.stringify({
          request: input.request,
          answerTemplate: 'report',
          reportRelevance: 'records',
          evidence: input.evidence.items.map(item => ({
            evidenceId: item.evidenceId,
            content: item.content,
          })),
        }),
      },
    ];
  },
  validateResult() {
    return { status: 'invalid', reason: 'No result is accepted here.' };
  },
};

const korean = (index: number) =>
  `합성 메모 ${index}: ` + '가나다라마바사'.repeat(90);
const tableRows = (index: number) =>
  Array.from(
    { length: 40 },
    (_, row) =>
      `2026-${String((row % 12) + 1).padStart(2, '0')}-${String((row % 28) + 1).padStart(2, '0')}|${360 + index}|${58 + (row % 9)}|${6000 + row * 7}`,
  ).join('\n');

function items(content: (index: number) => string): readonly EvidenceItem[] {
  return Array.from({ length: 8 }, (_, index) => ({
    sourceKind: 'personal_record',
    sourceId: `s${index}`,
    sourceRevision: `sr${index}`,
    evidenceId: `e${index}`,
    evidenceRevision: `er${index}`,
    locator: { kind: 'structured_record', recordId: `r${index}` },
    effectiveTime: '2035-01-02T00:00:00+09:00',
    reviewState: 'reviewed',
    content: content(index),
  }));
}

async function run(evidenceItems: readonly EvidenceItem[]) {
  const wires: LanguageModelRequest[] = [];
  const contextTokenCounter = nativeLikeTokenCounter();
  const { countPieces } = contextTokenCounter;
  const provider: LanguageModelProvider = {
    id: 'synthetic-local',
    kind: 'language-model',
    displayName: 'Synthetic local',
    capabilities: {
      inputTypes: ['text'],
      streaming: false,
      structuredOutput: true,
      toolCalling: true,
      requestControls: ['maxOutputTokens'],
    },
    contextTokenCounter,
    generate: jest.fn(async (wire: LanguageModelRequest) => {
      wires.push(wire);
      return providerSuccess({
        text: '{"decision":"needs_another_read"}',
        finishReason: 'complete' as const,
        toolCalls: [],
      });
    }),
  } as LanguageModelProvider;
  const task = withRoutedPossibilityAnalysisTask(
    base,
    { context },
    budget,
    routedStagedNativeVersion,
  );
  const evidence = { items: evidenceItems, coverage: [], conflicts: [] };
  const final = await buildTaskRequest(
    provider,
    task,
    {
      request,
      context,
      evidence,
      research: {
        allowedScope: scope,
        canRequestEvidence: false,
        candidateTools: [],
        remainingModelCalls: null,
        remainingResearchCycles: null,
        remainingToolCalls: null,
      },
    },
    budget,
  );
  if (final.status !== 'ready') throw new Error('No synthetic request.');
  const estimate = jest.spyOn(analysis, 'fitsAnalysisContext');
  const result = await runMultiAgentWorkflow({
    request,
    context,
    task,
    provider,
    initialEvidence: evidence,
    tools: [],
    consent: { authorize: async () => 'authorized' },
    execution: {
      operationRunId: 'synthetic-native-evidence',
      providerId: provider.id,
      modelId: 'synthetic-local-model',
      recipient: 'on-device',
      remoteProcessing: false,
      allowedScope: scope,
      budget,
    },
    revalidateEvidence: async () => true,
  });
  const estimateCalls = estimate.mock.calls.length;
  estimate.mockRestore();
  return { result, wires, countPieces, estimateCalls, final: final.request };
}

test('sends whole Korean evidence that the estimate would refuse', async () => {
  const evidence = items(korean);
  const { wires, countPieces, estimateCalls, final } = await run(evidence);
  expect(fitsAnalysisContext(final, 8192, 8192)).toBe(false);
  expect(countPieces).toHaveBeenCalled();
  expect(estimateCalls).toBe(0);
  expect(wires.length).toBeGreaterThan(0);
  const prompt = appleRequestPieces(wires[0]!)[0];
  for (const item of evidence)
    expect(
      'text' in prompt! &&
        prompt.text.includes(korean(Number(item.evidenceId.slice(1)))),
    ).toBe(true);
});

test('stops a numeric table the estimate admits before any dispatch', async () => {
  const { result, wires, countPieces, estimateCalls, final } = await run(
    items(tableRows),
  );
  expect(fitsAnalysisContext(final, 8192, 8192)).toBe(true);
  expect(countPieces).toHaveBeenCalled();
  expect(estimateCalls).toBe(0);
  expect(wires).toHaveLength(0);
  expect(result.status).toBe('budget_exceeded');
});

test('retains the compact continuation estimate on the stock native private-cloud route', async () => {
  const provider = applePrivateCloudComputeProvider;
  const execution = {
    operationRunId: 'synthetic-private-cloud-evidence',
    providerId: provider.id,
    modelId: 'apple-private-cloud-compute-default',
    recipient: 'synthetic-private-cloud-recipient',
    remoteProcessing: true,
    allowedScope: scope,
    budget: analysisWorkflowBudget({}),
  };
  const small: LanguageModelRequest = {
    messages: [{ role: 'user', content: korean(0) }],
  };
  const large: LanguageModelRequest = {
    messages: [{ role: 'user', content: korean(0).repeat(7) }],
  };
  expect(provider.capabilities.processing).toBe('remote');
  expect(provider.capabilities.contextWindowTokens).toBeUndefined();
  expect(fitsAnalysisContext(large)).toBe(false);
  expect(analysis.fitsRoutedAnalysisContext(large, true)).toBe(true);
  await expect(
    fitsSelectedAnalysisContext(provider, execution, small, undefined),
  ).resolves.toBe(true);
  await expect(
    fitsSelectedAnalysisContext(provider, execution, large, undefined),
  ).resolves.toBe(false);
});
