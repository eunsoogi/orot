import {
  chooseExplicitPossibilityVersion,
  routedOverviewConsultedVersion,
  routedOverviewDirectVersion,
  routedOverviewOwnedReadVersion,
} from '../routedPossibilityExperimentOwners';
import { buildTaskRequest } from '../../../../../packages/agent-runtime/src/multiAgent/requests';
import { serializeAppleRequest } from '../../providers/apple/serializeRequest';
import { fixture } from '../testSupport/conversationEnvelopeFixtures';
import { restoreColdRagInvocation } from '../../aiFeatures/integration/restoreColdRagInvocation';
import { COLD_RAG_FACTORY_VERSION } from '../../aiFeatures/integration/coldRagConversationState';
import { analysisWorkflowBudget } from '../../agent/evidenceWorkflowBudget';
import type { JsonObject } from '@orot/model-runtime';
import type { ConversationColdResumeDescriptor } from '../../storage/conversationColdResumeDescriptor';
import { freshPossibilityMeasuredEvidenceTask } from '../freshConversationTask';
import { withRoutedPossibilityAnalysisTask } from '../compactRoutedPossibilityPrompt';
import {
  freshRoutedPossibilityVersion,
  optInRoutedPossibilityAliasCorrection,
  optInStagedConsultedPossibility,
  routedStagedConsultedVersion,
} from '../routedPossibilityVersions';
import { input } from '../testSupport/structuredPossibilityReportFixture';

const budget = analysisWorkflowBudget({ contextWindowTokens: 8192 });
const question = input.request;
const signal = new AbortController().signal;
const descriptor = (
  taskVersion: string,
  context = input.context,
  clinical = '78',
) =>
  ({
    version: 1,
    request: question,
    checkpointId: 'synthetic-checkpoint',
    manifest: {
      requestId: 'synthetic-request',
      sessionId: 'synthetic-session',
      sessionVersion: 0,
      operationRunId: 'synthetic-operation',
      threadId: 'synthetic-thread',
      providerId: 'synthetic-provider',
      modelId: 'synthetic-model',
      recipient: 'device',
      inputIdentity: 'synthetic-input',
      contextIdentity: 'synthetic-context',
      scopeIdentity: 'synthetic-scope',
      approvalIdentity: 'synthetic-approval',
      budgetIdentity: 'synthetic-budget',
      workflowVersion: 'synthetic-version',
    },
    attempt: 0,
    sourceEpoch: 0,
    submittedInput: null,
    exactInput: 'synthetic exact input fixture',
    reconstruction: {
      factoryVersion: COLD_RAG_FACTORY_VERSION,
      invocation: {
        request: question,
        context: context as JsonObject,
        photo: null,
        task: {
          taskType: freshPossibilityMeasuredEvidenceTask.taskType,
          taskVersion,
          analysisClinicalVersion: clinical,
        },
      },
      external: {},
      registry: {},
      research: {},
      scope: {},
      sources: [],
      evidenceBatches: [],
    },
  }) satisfies ConversationColdResumeDescriptor;

test('only the exact owner binds a consulted invocation; fresh unowned reports use evidence-only alias correction', () => {
  const run = optInStagedConsultedPossibility(fixture().options);
  expect(freshRoutedPossibilityVersion('82', { ...run })).toBe(
    '82-alias-correction',
  );
  expect(freshRoutedPossibilityVersion('82', run)).toBe(
    routedStagedConsultedVersion,
  );
  expect(freshRoutedPossibilityVersion('82', run)).toBe('82-alias-correction');
  expect(freshRoutedPossibilityVersion('80')).toBe('80-alias-correction');
  expect(freshRoutedPossibilityVersion('83')).toBe('92');
  const correction = optInRoutedPossibilityAliasCorrection(fixture().options);
  expect(
    chooseExplicitPossibilityVersion('80', { ...correction }),
  ).toBeUndefined();
  expect(chooseExplicitPossibilityVersion('80', correction)).toBe(
    '80-alias-correction',
  );
  expect(chooseExplicitPossibilityVersion('80', correction)).toBeUndefined();
  const two = optInRoutedPossibilityAliasCorrection(
    optInStagedConsultedPossibility(fixture().options),
  );
  expect(freshRoutedPossibilityVersion('82', two)).toBe(
    routedStagedConsultedVersion,
  );
  expect(freshRoutedPossibilityVersion('82', two)).toBe('82-alias-correction');
});

test.each([
  '82',
  '90',
  '91',
  '92',
  '93',
  '94',
  '108',
  '80-alias-correction',
  '82-alias-correction',
  routedStagedConsultedVersion,
] as const)(
  'restores only the recorded execution contract for a protected app-routed report (%s)',
  version => {
    const restored = restoreColdRagInvocation({
      descriptor: descriptor(version),
      signal,
    });
    expect(restored.routedAnalysis).toBe(version);
    expect(restored.task).toBe(freshPossibilityMeasuredEvidenceTask);
    const rebuilt = withRoutedPossibilityAnalysisTask(
      restored.task,
      restored.original,
      budget,
      version,
    );
    expect(rebuilt.taskVersion).toBe(version);
    expect(Boolean(rebuilt.stagedConsultedResult)).toBe(
      version === routedStagedConsultedVersion,
    );
    expect(Boolean(rebuilt.omitRejectedResponseForInvalidResult)).toBe(
      version === '80-alias-correction' || version === '82-alias-correction',
    );
    const original = withRoutedPossibilityAnalysisTask(
      freshPossibilityMeasuredEvidenceTask,
      input,
      budget,
      version,
    );
    expect(rebuilt.createMessages(input)).toEqual(
      original.createMessages(input),
    );
    expect(rebuilt.createResultSchema?.(input)).toEqual(
      original.createResultSchema?.(input),
    );
  },
);

test.each([
  routedOverviewConsultedVersion,
  routedOverviewDirectVersion,
  routedOverviewOwnedReadVersion,
])('does not cold-relaunch %s without its original live owner', version => {
  expect(() =>
    restoreColdRagInvocation({
      descriptor: descriptor(version),
      signal,
    }),
  ).toThrow('Start a fresh Overview analysis.');
});

test('will not restore consulted route as ordinary text, a mismatched clinical identity, or an unknown task', () => {
  for (const invalid of [
    descriptor(routedStagedConsultedVersion, { intent: 'conversation' }),
    descriptor(routedStagedConsultedVersion, { intent: 'possibilities' }),
    descriptor(routedStagedConsultedVersion, {
      intent: 'possibilities',
      explicitPossibilityChoice: true,
      typedPossibilityReport: true,
      authoredCurrentRequest: true,
    }),
    descriptor(routedStagedConsultedVersion, input.context, '75'),
    descriptor('82-consulted-unknown'),
  ]) {
    expect(() =>
      restoreColdRagInvocation({ descriptor: invalid, signal }),
    ).toThrow(/Unsupported cold analysis identity|Unsupported cold task/);
  }
});

test.each(['82', '91'] as const)(
  'legacy v%s guided final still asks for regular model citations',
  async version => {
    const task = withRoutedPossibilityAnalysisTask(
      freshPossibilityMeasuredEvidenceTask,
      input,
      budget,
      version,
    );
    const selected = fixture().options.workflow.provider;
    const provider = {
      ...selected,
      capabilities: { ...selected.capabilities, structuredOutput: true },
    };
    const request = await buildTaskRequest(
      provider,
      task,
      {
        ...input,
        research: {
          allowedScope: { sourceKinds: ['personal_record'] },
          canRequestEvidence: false,
          candidateTools: [],
          remainingModelCalls: 1,
          remainingToolCalls: 0,
          remainingResearchCycles: 0,
        },
      },
      budget,
    );
    if (request.status !== 'ready')
      throw Error('Missing reconstructed legacy final.');
    expect(request.request.responseFormat?.sourceAttribution).toBeUndefined();
    const native = serializeAppleRequest(request.request, 8192);
    expect(native.instructions).toContain('Preserve supplied source IDs');
    expect(native.schema).toMatchObject({
      properties: [
        { name: 'type' },
        { name: 'value' },
        { name: 'citations', optional: false },
      ],
    });
  },
);
