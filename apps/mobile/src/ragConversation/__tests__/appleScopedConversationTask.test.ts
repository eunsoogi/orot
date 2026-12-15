import { APPLE_PCC_PROVIDER_ID, APPLE_PROVIDER_ID } from '@orot/provider-apple';
import type {
  EvidenceBatch,
  EvidenceSearchTool,
  TaskResponderInput,
} from '@orot/agent-runtime';
import { stableJson } from '../../aiFeatures/integration/evidenceUtils';
import { conversationToolDeclarations } from '../../conversationTools/conversationToolDeclarations';
import { scopeAppleConversationTask } from '../appleScopedConversationTask';
import { restoreConversationTask } from '../conversationTaskVersions';
import {
  freshConversationTask,
  freshPossibilityMeasuredEvidenceTask,
} from '../freshConversationTask';
import { freshCompactOrdinaryConversationTask } from '../compactOrdinaryConversation';

const evidence: EvidenceBatch = { items: [], coverage: [], conflicts: [] };
const turn: TaskResponderInput = { request: '어제 몇 걸음 걸었어?', evidence };
const declarations = conversationToolDeclarations;
type Options = Parameters<typeof scopeAppleConversationTask>[1];
const tool = (id: string, sourceKind: EvidenceSearchTool['sourceKind']) =>
  ({ id, sourceKind }) as EvidenceSearchTool;
const health = tool(declarations.health.id, 'personal_record');
const literature = tool(declarations.literature.id, 'external_medical');
const web = tool(declarations.web.id, 'external_medical');
const saved = tool(declarations.summaries.id, 'generated_artifact');
function options(
  tools: readonly EvidenceSearchTool[],
  providerId: string = APPLE_PROVIDER_ID,
  remoteProcessing = false,
): Options {
  return {
    entryIntent: 'conversation',
    workflow: {
      provider: { id: providerId, capabilities: { toolCalling: true } },
      execution: {
        providerId,
        remoteProcessing,
        allowedScope: {
          sourceKinds: [
            'personal_record',
            'generated_artifact',
            'external_medical',
          ],
        },
      },
      tools,
    },
  } as unknown as Options;
}

test('on-device with the health tool keeps relevant safety and sends requirements once', () => {
  const base = freshCompactOrdinaryConversationTask;
  const task = scopeAppleConversationTask(base, options([health]), evidence);
  const [oldUser] = base.createMessages(turn);
  const [newUser] = task.createMessages(turn);
  if (
    oldUser?.role !== 'user' ||
    typeof oldUser.content !== 'string' ||
    newUser?.role !== 'user' ||
    typeof newUser.content !== 'string'
  )
    throw Error('Expected one serialized user message in each task.');

  expect(task.systemPrompt).toContain('Missing days are unknown, not zero');
  expect(task.systemPrompt).toContain('a numeric disease probability');
  expect(task.systemPrompt).toContain('Cite exact current evidence IDs');
  for (const unrelated of [
    'For Europe PMC',
    'Use public-web-search',
    'Choose answerKind=prior_output',
    'When entryContext identifies a selected visit',
    'When asked about possible explanations',
  ])
    expect(task.systemPrompt).not.toContain(unrelated);
  const old = JSON.parse(oldUser.content);
  const { answerRequirements, temporalRequirements, ...rest } = old;
  expect(task.systemPrompt.split(answerRequirements)).toHaveLength(2);
  expect(task.systemPrompt.split(temporalRequirements)).toHaveLength(2);
  expect(JSON.parse(newUser.content)).toEqual(rest);
  expect(task.resultSchema).toBe(base.resultSchema);
  expect(task.createResultSchema).toBe(base.createResultSchema);
  expect(task.validateResult).toBe(base.validateResult);
  expect(task.isEvidenceIndependentResult).toBe(
    base.isEvidenceIndependentResult,
  );
  const restored = restoreConversationTask(task);
  expect(restored?.systemPrompt).toBe(task.systemPrompt);
  expect(stableJson(restored)).toBe(stableJson(task));
  expect(restored?.createMessages(turn)).toEqual(task.createMessages(turn));
  expect(
    restoreConversationTask({ ...task, taskVersion: '79:76:1000111' }),
  ).toBeUndefined();
});

test.each([
  [
    literature,
    'For Europe PMC sources provide literature entries',
    'Include the outcome and context',
  ],
  [
    web,
    'Use public-web-search when general web sources',
    'Use only supplied source dates',
  ],
  [
    saved,
    'A generated_artifact is a historical AI output',
    'reuse the earlier search query',
  ],
] as const)(
  'an available %s tool retains the exact relevant fragment',
  (offered, start, middle) => {
    const task = scopeAppleConversationTask(
      freshConversationTask,
      options([offered]),
      evidence,
    );
    const offset = freshConversationTask.systemPrompt.indexOf(start);
    const matches = freshConversationTask.systemPrompt
      .slice(offset)
      .split('. ');
    const end = matches.findIndex(clause => clause.includes(middle));
    expect(end).toBeGreaterThanOrEqual(1);
    expect(task.systemPrompt).toContain(
      matches.slice(0, end + 1).join('. ') + '. ',
    );
  },
);

test('ordinary no-lookup turns do not imply access to a configured but excluded source', () => {
  const o = options([health, literature, web, saved]);
  const unavailable = {
    ...o,
    workflow: {
      ...o.workflow,
      execution: {
        ...o.workflow.execution,
        allowedScope: {
          sourceKinds: ['personal_record' as const],
          sourceIds: [],
        },
      },
    },
  };
  const task = scopeAppleConversationTask(
    freshConversationTask,
    unavailable,
    evidence,
  );
  expect(task.systemPrompt).not.toContain('prefer local-health-context');
  expect(task.systemPrompt).not.toContain('Use public-web-search');
  expect(task.systemPrompt).not.toContain('For Europe PMC');
  expect(task.systemPrompt).not.toContain('Choose answerKind=prior_output');
  expect(task.systemPrompt).toContain('Choose answerKind=grounded');
  expect(task.systemPrompt).toContain('attributed user reports');
});

test('ordinary and mixed symptom turns keep the clinical attribution rules', () => {
  const task = scopeAppleConversationTask(
    freshConversationTask,
    options([health]),
    evidence,
  );
  expect(task.taskVersion.endsWith('00')).toBe(true);
  for (const required of [
    'tentative, evidence-supported explanations',
    'attributed user reports',
    'preserve conflicting reports',
    'material uncertainty',
    'contradictory citations',
    'does not establish indication, use, diagnosis, or causation',
  ])
    expect(task.systemPrompt).toContain(required);
  expect(restoreConversationTask(task)?.systemPrompt).toBe(task.systemPrompt);
});

test('plain possibility and actual selected visit preserve the separately requested rules', () => {
  const o = options([health]);
  expect(
    scopeAppleConversationTask(
      freshConversationTask,
      { ...o, entryIntent: 'possibilities' },
      evidence,
    ).systemPrompt,
  ).toContain('When asked about possible explanations');
  const visit = {
    ...o,
    targetVisitEvidence: { evidenceId: 'synthetic-visit' } as NonNullable<
      Options['targetVisitEvidence']
    >,
  };
  expect(
    scopeAppleConversationTask(freshConversationTask, visit, evidence)
      .systemPrompt,
  ).toContain('When entryContext identifies a selected visit');
  expect(
    scopeAppleConversationTask(
      freshPossibilityMeasuredEvidenceTask,
      o,
      evidence,
    ),
  ).toBe(freshPossibilityMeasuredEvidenceTask);
});

test.each([
  [APPLE_PCC_PROVIDER_ID, true],
  ['claude', true],
  ['gemini', true],
  ['medgemma', false],
  [APPLE_PROVIDER_ID, true],
] as const)(
  '%s stays on the byte-identical original contract (remote=%s)',
  (provider, remote) => {
    const base = freshConversationTask;
    expect(
      scopeAppleConversationTask(
        base,
        options([health], provider, remote),
        evidence,
      ),
    ).toBe(base);
    expect(restoreConversationTask(base)?.systemPrompt).toBe(base.systemPrompt);
  },
);
test('an incomplete workflow selection cannot replace the existing task', () => {
  const base = freshCompactOrdinaryConversationTask;
  const local = options([health]);
  // Simulate runtime omissions without claiming partial objects satisfy the wire type.
  for (const missing of [
    ['provider', 'execution', 'tools'],
    ['provider', 'execution'],
    ['provider', 'tools'],
    ['remoteProcessing'],
  ] as const) {
    const execution = { ...local.workflow.execution };
    const workflow = { ...local.workflow, execution };
    for (const key of missing)
      if (key === 'remoteProcessing') Reflect.deleteProperty(execution, key);
      else Reflect.deleteProperty(workflow, key);

    expect(
      scopeAppleConversationTask(base, { ...local, workflow }, evidence),
    ).toBe(base);
  }
});
