import {
  providerSuccess,
  type JsonObject,
  type LanguageModelRequest,
  type LanguageModelResponse,
} from '@orot/model-runtime';
import { runMultiAgentWorkflow, type MultiAgentWorkflowOptions } from '../src';
import {
  declaredResultTurn,
  MAX_DECLARED_RESULTS_PER_TURN,
} from '../src/multiAgent/declaredResultTurn';
import type { RuntimeContext } from '../src/multiAgent/runtimeContext';
import { preparePrivateOperationContext } from '../src/multiAgent/workflowPrivateContext';
import { initialState } from '../src/multiAgent/workflowSupport';
import { toLangChainMessages } from '../src/langchain/messages';
import { makeProvider, workflowOptions } from './multiAgent-external-evidence-fixtures';

type Options = MultiAgentWorkflowOptions<{ summary: string }>;
const refused = (id: string) =>
  ({
    id,
    description: 'Read synthetic records.',
    inputSchema: { type: 'object' },
    result: { status: 'outside_consent' },
  }) as const;
const answer: LanguageModelResponse = {
  text: JSON.stringify({ type: 'result', value: { summary: 'Done.' }, citations: [] }),
  toolCalls: [],
  finishReason: 'complete',
};

/** Calls what `next` names while a tool is listed, then answers. */
function setup(next: (index: number) => { name: string; arguments: object }, tools: string[]) {
  const base = makeProvider([]).provider;
  const requests: LanguageModelRequest[] = [];
  const provider = {
    ...base,
    capabilities: { ...base.capabilities, toolCalling: true },
    generate: async (request: LanguageModelRequest) => {
      const index = requests.push(request);
      if (index > 60) throw new Error('The turn has no bound.');
      return providerSuccess<LanguageModelResponse>(
        request.tools?.length
          ? {
              text: '',
              finishReason: 'tool_calls',
              toolCalls: [{ id: `call-${index}`, ...next(index) } as never],
            }
          : answer,
      );
    },
  };
  const defaults = workflowOptions(provider, {} as never);
  const options: Options = {
    ...defaults,
    execution: {
      ...defaults.execution,
      budget: { ...defaults.execution.budget, executionLimits: 'unbounded' },
    },
    tools: [],
    declaredResultTools: tools.map(refused),
    task: { ...defaults.task, isEvidenceIndependentResult: () => true },
  };
  return { options, requests };
}

test('the second call with the same input is answered and the next request lists no tool', async () => {
  const { options, requests } = setup(() => ({ name: 'one', arguments: { b: 1, a: 2 } }), ['one']);
  await expect(runMultiAgentWorkflow(options)).resolves.toMatchObject({ status: 'result' });
  expect(requests.map((request) => request.tools?.length ?? 0)).toEqual([1, 1, 0]);
  expect(requests[2]!.messages.filter(({ role }) => role === 'tool')).toHaveLength(2);
});

test('another tool or another input is no repetition, up to the bound', async () => {
  const names = Array.from(
    { length: MAX_DECLARED_RESULTS_PER_TURN - 2 },
    (_, index) => `tool-${index}`,
  );
  const each = setup((index) => ({ name: names[index - 1] ?? 'tool-0', arguments: {} }), names);
  await expect(runMultiAgentWorkflow(each.options)).resolves.toMatchObject({ status: 'result' });
  // Every tool answered once, and the first repetition ended the turn.
  expect(each.requests.filter((request) => request.tools?.length)).toHaveLength(names.length + 1);

  const varied = setup((index) => ({ name: 'one', arguments: { index } }), ['one']);
  await expect(runMultiAgentWorkflow(varied.options)).resolves.toMatchObject({ status: 'result' });
  expect(varied.requests).toHaveLength(MAX_DECLARED_RESULTS_PER_TURN + 1);
});

test('the order of the input fields does not make a new input', () => {
  const turn = declaredResultTurn();
  const call = (name: string, input: JsonObject) =>
    turn.answer({ name, arguments: input }, { status: 'outside_consent' }, []);
  call('one', { a: 1, b: 2 });
  call('two', { a: 1, b: 2 });
  expect(turn.settled()).toBe(false);
  call('one', { b: 2, a: 1 });
  expect(turn.settled()).toBe(true);
});

test.each([
  ['the names of the tools that can act', ['read', 'save']],
  ['an empty list when none can act', []],
])('only the first result of a turn carries %s', (_case, usable) => {
  const turn = declaredResultTurn();
  const results = [
    { status: 'nothing_to_act_on', reason: 'no_answer' },
    { status: 'outside_consent' },
  ] as const;
  expect(
    results.map((result, index) =>
      turn.answer({ name: 'one', arguments: { index } }, result, usable),
    ),
  ).toEqual([{ ...results[0], usableTools: usable }, results[1]]);
});

test('a paused turn keeps its count and its final step', async () => {
  const { options } = setup(() => ({ name: 'one', arguments: {} }), ['one']);
  const rows = new Map<string, { operationId: string; input: string; evidenceReferences: [] }>();
  const journal = {
    loadOrCreate: async (row: { operationId: string; input: string; evidenceReferences: [] }) => {
      rows.set(row.operationId, row);
      return { status: 'ready' };
    },
    loadPrepared: async (id: string) => rows.get(id),
  };
  const journaled = { ...options, operationJournal: journal as never };
  const context = (extra: Partial<RuntimeContext<{ summary: string }>> = {}) =>
    ({ options: journaled, ...extra }) as RuntimeContext<{ summary: string }>;
  const messages = toLangChainMessages(
    Array.from({ length: MAX_DECLARED_RESULTS_PER_TURN - 1 }, (_, index) => [
      {
        role: 'assistant' as const,
        content: '',
        toolCalls: [{ id: `call-${index}`, name: 'one', arguments: {} }],
      },
      { role: 'tool' as const, toolCallId: `call-${index}`, result: {} },
    ]).flat(),
  );
  const state = { ...initialState(journaled), modelCalls: 2 };
  for (const settled of [false, true]) {
    const paused = context({
      nativeToolMessages: [...messages],
      declaredResults: declaredResultTurn({ count: 1, settled }),
    });
    expect(await preparePrivateOperationContext(paused, state, 'model-2')).toBe(true);
    const resumed = context();
    const awaiting = { ...state, awaitingAuthorization: 'model-2' };
    expect(await preparePrivateOperationContext(resumed, awaiting, 'model-2')).toBe(true);
    expect(resumed.declaredResults?.settled()).toBe(settled);
    // The names were given before the pause, so they are not given again.
    expect(
      resumed.declaredResults!.answer(
        { name: 'one', arguments: { any: 'input' } },
        { status: 'outside_consent' },
        ['usable'],
      ),
    ).toEqual({ status: 'outside_consent' });
    expect(resumed.declaredResults?.settled()).toBe(true);
  }
});
