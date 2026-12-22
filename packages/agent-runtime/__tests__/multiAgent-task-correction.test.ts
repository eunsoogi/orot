import { MemorySaver } from '@langchain/langgraph/web';
import { providerSuccess, type LanguageModelProvider } from '@orot/model-runtime';
import {
  DEFAULT_MULTI_AGENT_BUDGET,
  runMultiAgentWorkflow,
  type MultiAgentWorkflowOptions,
} from '../src';
import { checkpointFromState, type WorkflowState } from '../src/multiAgent/state';

const reference = {
  sourceKind: 'personal_record' as const,
  sourceId: 'synthetic-record',
  sourceRevision: '1',
  evidenceId: 'synthetic-observation',
  evidenceRevision: '1',
  reviewState: 'reviewed' as const,
  effectiveTime: null,
  locator: { kind: 'structured_record' as const, recordId: 'synthetic-observation' },
};

const response = (value: string) =>
  providerSuccess({
    text: JSON.stringify({ type: 'result', value, citations: [reference] }),
    toolCalls: [],
    finishReason: 'complete' as const,
  });

/** Exercise correction through the real graph, consent, deadline and checkpoint boundaries with synthetic responses. */
function fixture(
  generate: LanguageModelProvider['generate'],
  omit = false,
): MultiAgentWorkflowOptions<string> {
  const provider: LanguageModelProvider = {
    kind: 'language-model',
    id: 'synthetic-correction',
    displayName: 'Synthetic',
    capabilities: {
      inputTypes: ['text'],
      streaming: false,
      structuredOutput: false,
      toolCalling: false,
    },
    generate,
  };
  return {
    execution: {
      operationRunId: 'correction-run',
      providerId: provider.id,
      modelId: 'synthetic',
      recipient: 'device',
      remoteProcessing: false,
      allowedScope: { sourceKinds: ['personal_record'] },
      budget: { ...DEFAULT_MULTI_AGENT_BUDGET, timeoutMs: 5000 },
    },
    provider,
    request: 'Synthetic task',
    task: {
      taskType: 'synthetic',
      taskVersion: '1',
      systemPrompt: 'Synthetic task',
      resultSchema: { type: 'string' },
      createMessages: () => [{ role: 'user', content: 'Synthetic current context' }],
      validateResult: (value) =>
        value === 'valid' ? { status: 'valid', value } : { status: 'invalid', reason: 'format' },
      correctionInstructionForInvalidResult: (reason) =>
        reason === 'format' ? 'Synthetic correction instruction' : undefined,
      omitRejectedResponseForInvalidResult: (reason) => omit && reason === 'format',
    },
    initialEvidence: {
      items: [{ ...reference, content: 'Synthetic current evidence' }],
      coverage: [
        {
          sourceKind: 'personal_record',
          searchedSourceIds: ['synthetic-record'],
          gaps: [],
          truncated: false,
          resultLimit: 1,
          returnedCount: 1,
        },
      ],
      conflicts: [],
    },
    tools: [],
    consent: { authorize: async () => 'authorized' },
    revalidateEvidence: async () => true,
  };
}

test.each(['text', 'structured', 'structured without example'] as const)(
  'corrects the rejected %s response once without persisting it in a checkpoint',
  async (format) => {
    const omit = format === 'structured without example';
    const rejected = JSON.stringify({ type: 'result', value: 'invalid', citations: [reference] });
    const initial = providerSuccess({
      text: format === 'text' ? rejected : 'Non-authoritative display text',
      ...(format !== 'text' ? { structuredOutput: JSON.parse(rejected) } : {}),
      toolCalls: [],
      finishReason: 'complete',
    });
    const generate = jest
      .fn()
      .mockResolvedValueOnce(initial)
      .mockResolvedValueOnce(response('valid'));
    const saver = new MemorySaver();
    const options = { ...fixture(generate, omit), checkpointer: saver };
    const config = { configurable: { thread_id: 'completed-correction' } };
    const result = await runMultiAgentWorkflow(options, { config });
    expect(result.status).toBe('result');
    expect(result.checkpoint.modelCalls).toBe(2);
    expect(result.checkpoint.terminal).toBe(true);
    expect(generate).toHaveBeenCalledTimes(2);
    const correction = generate.mock.calls[1][0];
    const examples = correction.messages.filter(
      (message: { role: string }) => message.role === 'assistant',
    );
    expect(examples.map((message: { content: string }) => JSON.parse(message.content))).toEqual(
      omit ? [] : [JSON.parse(rejected)],
    );
    expect(correction.messages.at(-1)).toEqual({
      role: 'user',
      content: 'Synthetic correction instruction',
    });
    expect(correction.tools).toBeUndefined();
    const tuple = await saver.getTuple(config);
    expect(JSON.stringify(tuple)).not.toContain('Synthetic correction instruction');
    expect(JSON.stringify(tuple)).not.toContain('Synthetic current context');
    expect(JSON.stringify(tuple)).not.toContain(rejected);
    const resumed = await runMultiAgentWorkflow(options, { config });
    expect(resumed.status).toBe('stale_evidence');
    expect(generate).toHaveBeenCalledTimes(2);
  },
);

test.each(['deadline', 'caller'] as const)(
  'stops an outstanding correction on %s and refuses replay or a late result',
  async (mode) => {
    let begin!: () => void;
    const began = new Promise<void>((resolve) => {
      begin = resolve;
    });
    let finish!: (value: ReturnType<typeof response>) => void;
    const pending = new Promise<ReturnType<typeof response>>((resolve) => {
      finish = resolve;
    });
    let correctionSignal: AbortSignal | undefined;
    const generate = jest
      .fn<
        ReturnType<LanguageModelProvider['generate']>,
        Parameters<LanguageModelProvider['generate']>
      >()
      .mockResolvedValueOnce(response('invalid'))
      .mockImplementationOnce(async (_request, invocation) => {
        correctionSignal = invocation?.signal;
        begin();
        return pending;
      });
    const options = fixture(generate);
    const saver = new MemorySaver();
    const config = { configurable: { thread_id: 'pending-correction-' + mode } };
    const controller = new AbortController();
    const runOptions = {
      ...options,
      checkpointer: saver,
      execution: {
        ...options.execution,
        budget: { ...options.execution.budget, timeoutMs: mode === 'deadline' ? 300 : 5000 },
      },
    };
    const workflow = runMultiAgentWorkflow(runOptions, { config, signal: controller.signal });
    await began;
    // The atomic responder node remains marked in flight during its correction. Resuming it may not redispatch either call.
    const tuple = await saver.getTuple(config);
    const saved = checkpointFromState(tuple!.checkpoint.channel_values as WorkflowState);
    expect(saved.pendingOperation?.kind).toBe('model');
    expect(JSON.stringify(tuple)).not.toContain('Synthetic correction instruction');
    if (mode === 'caller') controller.abort();
    const result = await workflow;
    expect(result.status).toBe(mode === 'deadline' ? 'budget_exceeded' : 'cancelled');
    expect(correctionSignal?.aborted).toBe(true);
    expect(result.checkpoint.terminal).toBe(true);
    const resumed = await runMultiAgentWorkflow(runOptions, { config, resumeFrom: saved });
    expect(resumed.status).toBe('stale_evidence');
    finish(response('valid'));
    await pending;
    expect(result.status).toBe(mode === 'deadline' ? 'budget_exceeded' : 'cancelled');
    expect(generate).toHaveBeenCalledTimes(2);
  },
);

test.each(['stale_evidence', 'consent_required'] as const)(
  'stops the sole correction before dispatch when evidence or approval changed (%s)',
  async (outcome) => {
    const generate = jest.fn(async () => response('invalid'));
    const options = fixture(generate, outcome === 'consent_required');
    let fresh = true;
    let consentCalls = 0;
    const result = await runMultiAgentWorkflow({
      ...options,
      execution: { ...options.execution, remoteProcessing: true },
      consent: {
        authorize: async () => {
          if (++consentCalls === 2) {
            if (outcome === 'consent_required') return 'denied';
            fresh = false;
          }
          return 'authorized';
        },
      },
      revalidateEvidence: async () => fresh,
    });
    expect(result.status).toBe(outcome);
    expect(consentCalls).toBe(2);
    expect(generate).toHaveBeenCalledTimes(1);
  },
);

test('a correction-guidance exception stays terminal rather than accepting or regenerating invalid output', async () => {
  const generate = jest.fn(async () => response('invalid'));
  const options = fixture(generate);
  const result = await runMultiAgentWorkflow({
    ...options,
    task: {
      ...options.task,
      correctionInstructionForInvalidResult: () => {
        throw new Error('Synthetic callback error');
      },
    },
  });
  expect(result.status).toBe('invalid_output');
  expect(generate).toHaveBeenCalledTimes(1);
});

describe('an app-owned report corrected until it stops advancing', () => {
  const report = (generate: LanguageModelProvider['generate'], correctUntilUnchanged = true) => {
    const options = fixture(generate);
    return {
      ...options,
      execution: {
        ...options.execution,
        budget: { ...options.execution.budget, executionLimits: 'unbounded' as const },
      },
      task: {
        ...options.task,
        ...(correctUntilUnchanged && { correctUntilUnchanged: true as const }),
        validateResult: (value: unknown) =>
          value === 'valid'
            ? { status: 'valid' as const, value: 'valid' }
            : { status: 'invalid' as const, reason: String(value).split(' ')[0]! },
        correctionInstructionForInvalidResult: (reason: string) => 'Correct the ' + reason,
      },
    };
  };
  const answers = (...values: string[]) => {
    const generate = jest.fn();
    for (const value of values) generate.mockResolvedValueOnce(response(value));
    return generate;
  };

  test('finishes after more corrections than the former single one', async () => {
    const generate = answers('dates', 'units', 'headings', 'length', 'valid');
    const result = await runMultiAgentWorkflow(report(generate));
    expect(result).toMatchObject({ status: 'result', value: 'valid' });
    expect(result.checkpoint.modelCalls).toBe(5);
    expect(generate).toHaveBeenCalledTimes(5);
    // Each request corrects the latest answer, not an earlier rejection.
    expect(generate.mock.calls[4]![0].messages.at(-1).content).toBe('Correct the length');
    expect(JSON.stringify(generate.mock.calls[4]![0])).not.toContain('Correct the units');
  });

  test.each([
    ['the same reason in other words', ['dates one', 'units', 'dates two', 'valid'], 3],
    ['the same answer', ['dates', 'dates', 'valid'], 2],
  ])('stops without another request on %s', async (_, values, calls) => {
    const generate = answers(...values);
    const result = await runMultiAgentWorkflow(report(generate));
    expect(result.status).toBe('invalid_output');
    expect(generate).toHaveBeenCalledTimes(calls);
  });

  test('other tasks keep their single correction', async () => {
    const generate = answers('dates', 'units', 'valid');
    const result = await runMultiAgentWorkflow(report(generate, false));
    expect(result.status).toBe('invalid_output');
    expect(generate).toHaveBeenCalledTimes(2);
  });
});
