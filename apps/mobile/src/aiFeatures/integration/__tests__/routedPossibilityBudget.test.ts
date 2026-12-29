import type { JsonObject, LanguageModelRequest } from '@orot/model-runtime';
import {
  fitsAnalysisContext,
  nativeAnalysisWindow,
} from '../../../../../../packages/agent-runtime/src/multiAgent/analysisContextBudget';
import { EVIDENCE_WORKFLOW_BUDGET } from '../../../agent/evidenceWorkflowBudget';
import { routedPossibilityBudget } from '../routedPossibilityBudget';

const execution = {
  operationRunId: 'synthetic',
  providerId: 'synthetic-provider',
  modelId: 'synthetic-model',
  recipient: 'synthetic-recipient',
  remoteProcessing: false,
  allowedScope: { sourceKinds: ['personal_record' as const] },
  budget: { ...EVIDENCE_WORKFLOW_BUDGET, maxModelCalls: 2 },
};

const original = {
  execution,
  tools: [{ id: 'synthetic-tool' }],
  report: { id: 'prior-report' },
};
const explicit = { intent: 'possibilities', explicitPossibilityChoice: true };
const typed = {
  intent: 'possibilities',
  typedPossibilityReport: true,
  authoredCurrentRequest: true,
};
const selected = {
  contextWindowTokens: 8192,
  nativeContextAdmission: true,
} as const;

test.each([explicit, typed])(
  'admits only the route’s report budget, preserving the same source scope and previously charged calls',
  context => {
    const next = routedPossibilityBudget(original, context, selected);
    expect(nativeAnalysisWindow(next.execution)).toBe(8192);
    expect(next.execution.allowedScope).toBe(original.execution.allowedScope);
    expect(next.execution.recipient).toBe(original.execution.recipient);
    expect(next.execution.budget.maxModelCalls).toBe(2);
    expect(next.tools).toBe(original.tools);
    expect(next.report).toBe(original.report);
  },
);

const deniedContexts: readonly JsonObject[] = [
  { intent: 'conversation', explicitPossibilityChoice: true },
  { intent: 'possibilities' },
  { intent: 'possibilities', typedPossibilityReport: true },
  { ...typed, photoAttachment: true },
];
test.each(deniedContexts)(
  'does not grant restored plain follow-up, unapproved text or photos an analysis budget',
  context => {
    expect(routedPossibilityBudget(original, context, selected)).toBe(original);
  },
);

test('never guesses native capacity; charges synthetic evidence and typed reply against smaller and unknown windows', () => {
  const compute = (window: number) =>
    routedPossibilityBudget(original, explicit, {
      contextWindowTokens: window,
      nativeContextAdmission: true,
    }).execution;
  const large: LanguageModelRequest = {
    messages: [
      { role: 'system', content: 'Synthetic validator' },
      {
        role: 'tool',
        toolCallId: 'synthetic-tool',
        result: { sample: 'placeholder '.repeat(550) },
      },
    ],
    responseFormat: { name: 'synthetic', schema: { type: 'object' } },
  };
  expect(fitsAnalysisContext(large, nativeAnalysisWindow(compute(4096)))).toBe(
    false,
  );
  expect(fitsAnalysisContext(large, nativeAnalysisWindow(compute(8192)))).toBe(
    true,
  );
  const opaque = routedPossibilityBudget(original, explicit, {}).execution;
  expect(nativeAnalysisWindow(opaque)).toBeUndefined();
  expect(
    fitsAnalysisContext({
      ...large,
      messages: [{ role: 'user', content: '합성 근거 '.repeat(850) }],
    }),
  ).toBe(false);
  expect(
    nativeAnalysisWindow(
      routedPossibilityBudget(
        { ...original, execution: { ...execution, remoteProcessing: true } },
        explicit,
        selected,
      ).execution,
    ),
  ).toBe(8192);
  expect(
    nativeAnalysisWindow(
      routedPossibilityBudget(
        { ...original, execution: { ...execution, remoteProcessing: true } },
        explicit,
        { contextWindowTokens: 8192 },
      ).execution,
    ),
  ).toBeUndefined();
});
