import type { LanguageModelRequest } from '@orot/model-runtime';
import { DEFAULT_MULTI_AGENT_BUDGET } from '../src/multiAgent/contracts';
import { callModel } from '../src/multiAgent/modelCall';
import { makeProvider } from './multiAgent-external-evidence-fixtures';
import { authorizeModelCall } from '../src/multiAgent/modelAuthorization';
import {
  analysisContextWindow,
  fitsAnalysisContext,
} from '../src/multiAgent/analysisContextBudget';

const initial = {
  messages: [
    { role: 'system', content: 'Use only provided facts and cite them.' },
    { role: 'user', content: 'Summarize the marked entries.' },
  ],
  tools: [{ name: 'find_facts', description: 'Find exact facts', inputSchema: { type: 'object' } }],
  responseFormat: { name: 'summary', schema: { type: 'object' } },
} satisfies LanguageModelRequest;

function followUp(repetitions: number): LanguageModelRequest {
  return {
    ...initial,
    messages: [
      ...initial.messages,
      {
        role: 'assistant',
        content: '',
        toolCalls: [{ id: 'one', name: 'find_facts', arguments: {} }],
      },
      {
        role: 'tool',
        toolCallId: 'one',
        result: { source: 'ref-1', summary: '증거 '.repeat(repetitions) },
      },
    ],
  };
}

const execution = {
  operationRunId: 'analysis-run',
  providerId: 'synthetic-provider',
  modelId: 'synthetic-model',
  recipient: 'synthetic-recipient',
  remoteProcessing: true,
  allowedScope: { sourceKinds: [] },
  budget: {
    ...DEFAULT_MULTI_AGENT_BUDGET,
    executionLimits: 'unbounded',
    contextProfile: 'analysis_8k',
  },
} as const;

it('admits sparse and cited mixed input without rewriting the authorized payload', async () => {
  const authorize = jest.fn(async () => 'authorized' as const);
  const signal = new AbortController().signal;
  for (const request of [initial, followUp(3)]) {
    const grant = await authorizeModelCall(request, execution, { authorize }, signal);
    expect(grant.status).toBe('authorized');
    expect(authorize).toHaveBeenLastCalledWith(expect.objectContaining({ payload: request }));
    if (grant.status === 'authorized') expect(grant.consume(request, execution, signal)).toBe(true);
  }
});

it('blocks oversized new contracts and accumulated tool output before consent, not after dispatch', async () => {
  const authorize = jest.fn(async () => 'authorized' as const);
  const signal = new AbortController().signal;
  const longText = '글'.repeat(3000);
  const tooLarge = [
    followUp(1200),
    { ...initial, maxOutputTokens: 8000 },
    { ...initial, messages: [{ role: 'system', content: longText }] },
    { ...initial, tools: [{ ...initial.tools[0], description: longText }] },
    {
      ...initial,
      responseFormat: { ...initial.responseFormat, schema: { description: longText } },
    },
  ] satisfies LanguageModelRequest[];
  for (const request of tooLarge) {
    expect(fitsAnalysisContext(request)).toBe(false);
    await expect(
      authorizeModelCall(request, { ...execution, remoteProcessing: false }, { authorize }, signal),
    ).resolves.toEqual({
      status: 'budget_exceeded',
    });
  }
  expect(authorize).not.toHaveBeenCalled();
});

it('does not change ordinary chat, or report overflow instead of prior cancellation', async () => {
  const authorize = jest.fn(async () => 'authorized' as const);
  const controller = new AbortController();
  const request = followUp(1200);
  const chat = { ...execution, budget: { ...execution.budget, contextProfile: undefined } };
  await expect(
    authorizeModelCall(request, chat, { authorize }, controller.signal),
  ).resolves.toMatchObject({
    status: 'authorized',
  });
  controller.abort();
  await expect(
    authorizeModelCall(request, execution, { authorize }, controller.signal),
  ).resolves.toMatchObject({
    status: 'cancelled',
  });
  expect(authorize).toHaveBeenCalledTimes(1);
});

it('honors a smaller trusted remote capability and retains the local 8k ceiling', async () => {
  const authorize = jest.fn(async () => 'authorized' as const);
  const signal = new AbortController().signal;
  const request = followUp(500);
  expect(fitsAnalysisContext(request)).toBe(true);
  await expect(
    authorizeModelCall(request, execution, { authorize }, signal, 4096),
  ).resolves.toEqual({
    status: 'budget_exceeded',
  });
  expect(fitsAnalysisContext(followUp(1200), 32000)).toBe(false);
  expect(authorize).not.toHaveBeenCalled();
});

it('checks selected-only remote limits and never admits an invalid output reserve', async () => {
  const authorize = jest.fn(async () => 'authorized' as const);
  const signal = new AbortController().signal;
  const selected = { ...execution, budget: { ...execution.budget, contextWindowTokens: 4096 } };
  await expect(authorizeModelCall(followUp(500), selected, { authorize }, signal)).resolves.toEqual(
    { status: 'budget_exceeded' },
  );
  await expect(
    authorizeModelCall({ ...initial, maxOutputTokens: -1 }, execution, { authorize }, signal),
  ).resolves.toEqual({ status: 'budget_exceeded' });
  expect(authorize).not.toHaveBeenCalled();
});

it('can defer to positive local native measurement but never on a remote route', async () => {
  const authorize = jest.fn(async () => 'authorized' as const);
  const signal = new AbortController().signal;
  const nativeBudget = {
    ...execution.budget,
    contextWindowTokens: 4096,
    nativeContextAdmission: true,
  } as const;
  const request = followUp(1000);
  await expect(
    authorizeModelCall(request, { ...execution, budget: nativeBudget }, { authorize }, signal),
  ).resolves.toEqual({
    status: 'budget_exceeded',
  });
  await expect(
    authorizeModelCall(
      request,
      { ...execution, remoteProcessing: false, budget: nativeBudget },
      { authorize },
      signal,
    ),
  ).resolves.toMatchObject({
    status: 'authorized',
  });
  expect(authorize).not.toHaveBeenCalled();
});

it('charges decoded quoted content without counting transport-escaping as model text', async () => {
  const signal = new AbortController().signal;
  const authorize = jest.fn(async () => 'authorized' as const);
  const request = { messages: [{ role: 'user', content: '"abc"'.repeat(1350) }] } as const;
  await expect(
    authorizeModelCall(request, execution, { authorize }, signal),
  ).resolves.toMatchObject({
    status: 'authorized',
  });
  expect(authorize).toHaveBeenLastCalledWith(expect.objectContaining({ payload: request }));
  expect(fitsAnalysisContext({ messages: [{ role: 'user', content: '"abc"'.repeat(2000) }] })).toBe(
    false,
  );
});

it('forwards the stricter adapter limit to positive native admission without changing the request', async () => {
  const { provider, generate } = makeProvider(['synthetic result']);
  const selected = {
    ...execution,
    remoteProcessing: false,
    budget: { ...execution.budget, contextWindowTokens: 8192, nativeContextAdmission: true },
  } as const;
  const adapter = {
    ...provider,
    capabilities: { ...provider.capabilities, contextWindowTokens: 4096 },
  };
  const consent = { authorize: jest.fn(async () => 'authorized' as const) };
  const signal = new AbortController().signal;
  const request = { messages: [{ role: 'user', content: 'A synthetic question' }] } as const;
  await expect(callModel(adapter, request, selected, consent, signal)).resolves.toMatchObject({
    status: 'response',
  });
  expect(generate).toHaveBeenCalledWith(
    request,
    expect.objectContaining({ analysisContextWindow: 4096 }),
  );
  expect(consent.authorize).not.toHaveBeenCalled();
  generate.mockClear();
  await expect(
    callModel(
      {
        ...adapter,
        capabilities: { ...adapter.capabilities, contextWindowTokens: Number.NaN },
      },
      request,
      selected,
      consent,
      signal,
    ),
  ).resolves.toEqual({ status: 'budget_exceeded' });
  expect(generate).not.toHaveBeenCalled();
});

it.each([
  [undefined, undefined, undefined],
  [4096, undefined, 4096],
  [16384, 4096, 4096],
  [2048, 8192, 2048],
  [16384, 32768, 8192],
  [0, 8192, undefined],
  [4096, NaN, undefined],
  [8192, 0.5, undefined],
] as const)(
  'uses the same trusted window for prompts and admission (%s, %s)',
  (adapter, selected, expected) => {
    expect(analysisContextWindow(adapter, selected)).toBe(expected);
    const admitted = fitsAnalysisContext(initial, adapter, selected);
    expect(admitted).toBe(
      expected !== undefined || (adapter === undefined && selected === undefined),
    );
  },
);

it.each([undefined, 32000])(
  'authorizes the unchanged cited remote continuation that exceeds the local analysis window (%s)',
  async (contextWindowTokens) => {
    const signal = new AbortController().signal;
    const consent = { authorize: jest.fn(async () => 'authorized' as const) };
    for (const request of [initial, followUp(1200)]) {
      const grant = await authorizeModelCall(
        request,
        execution,
        consent,
        signal,
        contextWindowTokens,
      );
      expect(grant).toMatchObject({ status: 'authorized' });
      if (grant.status !== 'authorized') throw new Error('Expected a fresh exact grant');
      expect(grant.consume(request, execution, signal)).toBe(true);
      expect(consent.authorize).toHaveBeenLastCalledWith(
        expect.objectContaining({ recipient: execution.recipient, payload: request }),
      );
    }
  },
);
