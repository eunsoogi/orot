import { providerSuccess, type JsonValue } from '@orot/model-runtime';
import {
  DEFAULT_MULTI_AGENT_BUDGET,
  runMultiAgentWorkflow,
  type MultiAgentWorkflowOptions,
} from '../src';

const items = ['first', 'second'].map((id) => ({
  sourceKind: 'personal_record' as const,
  sourceId: id,
  sourceRevision: '1',
  evidenceId: id,
  evidenceRevision: '1',
  reviewState: 'reviewed' as const,
  effectiveTime: null,
  locator: { kind: 'structured_record' as const, recordId: id },
  content: 'Synthetic current observation ' + id,
}));
const answer = (value: JsonValue, citations = ['first', 'second']) =>
  providerSuccess({
    text: JSON.stringify({ type: 'result', value, citations }),
    toolCalls: [],
    finishReason: 'complete' as const,
  });

function fixture(
  responses: readonly ReturnType<typeof answer>[],
  mode?: 'unbound' | 'invalid-subset' | 'all-evidence' | 'no-opt-in',
) {
  const generate = jest
    .fn()
    .mockImplementation(async () => responses[generate.mock.calls.length - 1]);
  let fresh = true;
  const subset = jest.fn((value: JsonValue) =>
    Array.isArray(value) && value.includes('accepted first') && !value.includes('unsafe')
      ? {
          value: mode === 'invalid-subset' ? ['rejected second'] : ['accepted first'],
          citationIds: [mode === 'unbound' ? 'second' : 'first'],
        }
      : undefined,
  );
  const options: MultiAgentWorkflowOptions<JsonValue> = {
    execution: {
      operationRunId: 'synthetic-checked-subset',
      providerId: 'synthetic-subset-provider',
      modelId: 'synthetic-model',
      recipient: 'device',
      remoteProcessing: false,
      allowedScope: { sourceKinds: ['personal_record'] },
      budget: { ...DEFAULT_MULTI_AGENT_BUDGET, timeoutMs: 5000 },
    },
    provider: {
      kind: 'language-model',
      id: 'synthetic-subset-provider',
      displayName: 'Synthetic',
      capabilities: {
        inputTypes: ['text'],
        streaming: false,
        structuredOutput: false,
        toolCalling: false,
      },
      generate,
    },
    request: 'Synthetic task',
    task: {
      taskType: 'synthetic-subset',
      taskVersion: '1',
      systemPrompt: 'Synthetic report',
      resultSchema: { type: 'array', items: { type: 'string' } },
      createMessages: () => [{ role: 'user', content: 'Synthetic current observations' }],
      validateResult: (value, _input, citations) =>
        Array.isArray(value) &&
        value.length === 1 &&
        value[0] === 'accepted first' &&
        citations?.length === 1 &&
        citations[0]?.evidenceId === 'first'
          ? { status: 'valid', value }
          : { status: 'invalid', reason: 'invalid candidate' },
      correctionInstructionForInvalidResult: () => 'Correct only against current evidence.',
      ...(mode !== 'no-opt-in' && { recoverCorrectedSubset: subset }),
      ...(mode === 'all-evidence' && { requireAllEvidenceCitations: true }),
    },
    initialEvidence: {
      items,
      coverage: [
        {
          sourceKind: 'personal_record',
          searchedSourceIds: ['first', 'second'],
          gaps: [],
          truncated: false,
          resultLimit: 2,
          returnedCount: 2,
        },
      ],
      conflicts: [],
    },
    tools: [],
    consent: { authorize: async () => 'authorized' },
    revalidateEvidence: async () => fresh,
  };
  return { options, generate, subset, retire: () => (fresh = false) };
}

const mixed = ['accepted first', 'rejected second'];
const invalid = ['rejected first', 'rejected second'];

test.each([false, true])(
  'a currently checked subset settles without requiring a preceding partial result (correction=%s)',
  async (correction) => {
    const f = fixture(
      correction ? [answer(invalid), answer(mixed)] : [answer(mixed), answer(invalid)],
    );
    const result = await runMultiAgentWorkflow(f.options);
    expect(result).toMatchObject({
      status: 'result',
      value: ['accepted first'],
      citations: [expect.objectContaining({ evidenceId: 'first', evidenceRevision: '1' })],
    });
    expect(result.checkpoint.modelCalls).toBe(correction ? 2 : 1);
    expect(f.generate).toHaveBeenCalledTimes(correction ? 2 : 1);
  },
);

test.each([
  ['unbound', ['first']],
  ['invalid-subset', ['first', 'second']],
  ['all-evidence', ['first', 'second']],
  ['no-opt-in', ['first', 'second']],
] as const)('does not accept a subset with %s', async (mode, ids) => {
  const response = answer(mixed, [...ids]);
  const f = fixture([response, response], mode);
  expect((await runMultiAgentWorkflow(f.options)).status).toBe('invalid_output');
  if (mode === 'all-evidence' || mode === 'no-opt-in') expect(f.subset).not.toHaveBeenCalled();
  expect(f.generate).toHaveBeenCalledTimes(2);
});

test.each(['all-invalid', 'unsafe', 'foreign-envelope'] as const)(
  'cannot turn %s into a subset',
  async (mode) => {
    const response =
      mode === 'foreign-envelope'
        ? answer(mixed, ['first', 'foreign'])
        : answer(mode === 'unsafe' ? ['accepted first', 'unsafe'] : invalid);
    const f = fixture([response, response]);
    expect((await runMultiAgentWorkflow(f.options)).status).toBe('invalid_output');
    if (mode === 'foreign-envelope') expect(f.subset).not.toHaveBeenCalled();
  },
);

test('source retirement after the subset approves still prevents publication', async () => {
  const f = fixture([answer(mixed), answer(mixed)]);
  const validate = f.options.task.validateResult;
  const result = await runMultiAgentWorkflow({
    ...f.options,
    task: {
      ...f.options.task,
      validateResult: (...args) => {
        const checked = validate(...args);
        if (checked.status === 'valid') f.retire();
        return checked;
      },
    },
  });
  expect(result.status).toBe('stale_evidence');
});
