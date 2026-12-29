import { DEFAULT_MULTI_AGENT_BUDGET } from '@orot/agent-runtime';
import { buildTaskRequest } from '../../../../../packages/agent-runtime/src/multiAgent/requests';
import { serializeAppleRequest } from '../../providers/apple/serializeRequest';
import type { AppleNativeSchema } from '../../providers/apple/schema';
import { parseConversationReport } from '../conversationReportTemplate';
import { runRagConversationTurn } from '../service';
import { fixture, response } from '../testSupport/conversationEnvelopeFixtures';
import {
  answer,
  input,
} from '../testSupport/structuredPossibilityReportFixture';
import { freshPossibilityMeasuredEvidenceTask } from '../freshConversationTask';
import {
  freshRoutedPossibilityVersion,
  routedPossibilityAnalysisBaseVersion,
  routedPossibilityTaskVersion,
  usesStagedRoutedPossibility,
  withRoutedPossibilityAnalysisTask,
} from '../compactRoutedPossibilityPrompt';

jest.mock('../../storage/secureDatabase', () =>
  require('../../../test-support/secureDatabaseMock').sourcePresenceMock(),
);

const budget = {
  ...DEFAULT_MULTI_AGENT_BUDGET,
  timeoutMs: null,
  contextProfile: 'analysis_8k' as const,
  contextWindowTokens: 8_192,
};

function field(schema: AppleNativeSchema | undefined, name: string) {
  return schema?.kind === 'object'
    ? schema.properties.find(property => property.name === name)?.schema
    : undefined;
}

function knownPair(
  schema: AppleNativeSchema | undefined,
  kind: string,
  body: 'string' | 'object',
): boolean {
  if (schema?.kind === 'union')
    return schema.choices.some(choice => knownPair(choice, kind, body));
  const selected = field(schema, 'answerKind');
  const answerSchema = field(schema, 'answer');
  return (
    selected?.kind === 'enum' &&
    selected.values.includes(kind) &&
    (answerSchema?.kind === body ||
      (answerSchema?.kind === 'union' &&
        answerSchema.choices.some(choice => choice.kind === body)))
  );
}

const evidenceInput = {
  ...input,
  research: {
    allowedScope: { sourceKinds: ['personal_record' as const] },
    canRequestEvidence: false,
    candidateTools: [],
    remainingModelCalls: null,
    remainingToolCalls: null,
    remainingResearchCycles: null,
  },
};

test.each([
  ['80', false],
  ['82', true],
  ['83', true],
] as const)(
  'fresh routed planner %s preserves its replay plan but cannot guide grounded prose',
  async (older, staged) => {
    const version = freshRoutedPossibilityVersion(older);
    const oldTask = withRoutedPossibilityAnalysisTask(
      freshPossibilityMeasuredEvidenceTask,
      input,
      budget,
      older,
    );
    const task = withRoutedPossibilityAnalysisTask(
      freshPossibilityMeasuredEvidenceTask,
      input,
      budget,
      version,
    );
    expect(task.taskVersion).toBe(version);
    expect(routedPossibilityTaskVersion(version)).toBe(version);
    expect(routedPossibilityTaskVersion('toString')).toBeUndefined();
    expect(routedPossibilityAnalysisBaseVersion(task)).toBe('78');
    expect(usesStagedRoutedPossibility(version)).toBe(staged);
    expect(task.systemPrompt).toBe(oldTask.systemPrompt);
    expect(task.createMessages(evidenceInput)).toEqual(
      oldTask.createMessages(evidenceInput),
    );
    expect(task.validateResult).toBe(oldTask.validateResult);
    const { options } = fixture();
    const p = options.workflow.provider;
    const provider = {
      ...p,
      capabilities: { ...p.capabilities, structuredOutput: true },
    };
    const wire = async (selected: typeof task) => {
      const request = await buildTaskRequest(
        provider,
        selected,
        evidenceInput,
        budget,
      );
      if (request.status !== 'ready')
        throw Error('Expected a valid task request.');
      return field(
        serializeAppleRequest(request.request, 8_192).schema,
        'value',
      );
    };
    expect(knownPair(await wire(oldTask), 'grounded', 'string')).toBe(true);
    const value = await wire(task);
    expect(knownPair(value, 'grounded', 'string')).toBe(false);
    expect(knownPair(value, 'grounded', 'object')).toBe(true);
    expect(knownPair(value, 'conversation', 'string')).toBe(true);
    expect(knownPair(value, 'conversation', 'object')).toBe(false);
    expect(knownPair(value, 'prior_output', 'string')).toBe(true);
    const [item] = input.evidence.items;
    const literature = {
      ...evidenceInput,
      evidence: {
        ...input.evidence,
        items: [
          {
            ...item!,
            sourceKind: 'external_medical' as const,
            sourceId: 'europe-pmc',
          },
        ],
      },
    };
    expect(task.createResultSchema!(literature)).toEqual(
      oldTask.createResultSchema!(literature),
    );
  },
);

test.each([
  'quick-action',
  'typed',
  'conversation',
  'wrong-citation',
  'duplicate',
] as const)(
  'the live routed writer binds checked aliases once: %s',
  async mode => {
    const f = fixture();
    const provider = f.options.workflow.provider;
    const ground = mode !== 'conversation';
    const alias = mode === 'wrong-citation' ? 'unknown' : 'synthetic-evidence';
    f.generate.mockReset().mockImplementation(async () => {
      return response({
        type: 'result',
        value: {
          answerKind: ground ? 'grounded' : 'conversation',
          answer: ground ? answer : '어떤 증상부터 확인할까요?',
          ...(ground && {
            supportingEvidenceIds:
              mode === 'duplicate' ? [alias, alias] : [alias],
          }),
        },
      });
    });
    const result = await runRagConversationTurn({
      ...f.options,
      question: input.request,
      entryIntent: 'possibilities',
      explicitPossibilityChoice: mode !== 'typed' && mode !== 'conversation',
      authoredCurrentRequest: mode === 'typed' || mode === 'conversation',
      typedPossibilityReport: mode === 'typed' || mode === 'conversation',
      workflow: {
        ...f.options.workflow,
        execution: { ...f.options.workflow.execution, budget },
        provider: {
          ...provider,
          capabilities: { ...provider.capabilities, structuredOutput: true },
        },
      },
    });
    expect(f.generate).toHaveBeenCalledTimes(mode === 'duplicate' ? 2 : 1);
    const wire = serializeAppleRequest(f.generate.mock.calls[0]![0], 8_192);
    const schema = wire.nativeResponseSchema;
    expect(field(schema, 'citations')).toBeUndefined();
    expect(JSON.stringify(schema)).toContain('supportingEvidenceIds');
    const value = field(schema, 'value');
    expect(knownPair(value, 'grounded', 'string')).toBe(false);
    expect(knownPair(value, 'grounded', 'object')).toBe(true);
    if (mode === 'wrong-citation' || mode === 'duplicate') {
      expect(result.status).not.toBe('answer');
      return;
    }
    expect(result.status).toBe('answer');
    if (result.status !== 'answer') throw Error('Expected an admitted result.');
    if (ground) {
      expect(parseConversationReport(result.answer)?.sections).toHaveLength(5);
      expect(result.citations.map(ref => ref.evidenceId)).toEqual([alias]);
    } else {
      expect(result.answer).toEqual('어떤 증상부터 확인할까요?');
      expect(result.citations).toEqual([]);
    }
  },
);
