import type { LanguageModelMessage, LanguageModelRequest } from '@orot/model-runtime';
import type { TaskResponderInput } from '../src/multiAgent/contracts';
import { fitsAnalysisContext } from '../src/multiAgent/analysisContextBudget';
import { buildOverflowPortableResult } from '../src/multiAgent/overflowPortableResult';
import { buildTaskRequest } from '../src/multiAgent/requests';
import type { RuntimeContext } from '../src/multiAgent/runtimeContext';
import type { WorkflowState } from '../src/multiAgent/state';

const mockFrames: LanguageModelMessage[] = ['records', 'artifact'].flatMap<LanguageModelMessage>(
  (id) => [
    { role: 'assistant', content: '', toolCalls: [{ id, name: id, arguments: {} }] },
    { role: 'tool', toolCallId: id, result: {} },
  ],
);
const mockTools = [{ name: 'records', description: 'Exact allowed read', inputSchema: {} }];
jest.mock('../src/multiAgent/requests', () => ({ buildTaskRequest: jest.fn() }));
jest.mock('../src/multiAgent/nativeTools', () => ({
  nativeToolMessagesForRequest: () => mockFrames,
  withNativeTools: (_context: unknown, _state: unknown, request: LanguageModelRequest) => ({
    ...request,
    tools: mockTools,
    messages: [...request.messages, ...mockFrames],
  }),
}));
const budget = { contextProfile: 'analysis_8k' };
const state = { budget, phase: 'revised_response', toolCalls: 2 } as WorkflowState;
const input = {} as TaskResponderInput;

function fixture(contextWindowTokens: number | null = 8192) {
  const validateResult = jest.fn();
  const instructions = jest.fn(() => 'Same original result contract, shorter guidance.');
  const context = {
    options: {
      task: { overflowPortableResultInstructions: instructions, validateResult },
      provider: { capabilities: contextWindowTokens === null ? {} : { contextWindowTokens } },
      execution: { budget, remoteProcessing: true },
    },
    signal: new AbortController().signal,
  } as unknown as RuntimeContext<unknown>;
  const small: LanguageModelRequest = {
    messages: [{ role: 'user', content: 'short result instructions' }],
  };
  const offered: LanguageModelRequest = {
    tools: mockTools,
    messages: [{ role: 'system', content: 'x'.repeat(17_000) }, ...mockFrames],
  };
  return { validateResult, instructions, context, small, offered };
}

beforeEach(() => jest.clearAllMocks());

test('keeps an in-budget exact request untouched, without consulting the alternate contract', async () => {
  const run = fixture();
  expect(await buildOverflowPortableResult(run.context, state, run.small, input)).toBeUndefined();
  expect(run.instructions).not.toHaveBeenCalled();
  expect(buildTaskRequest).not.toHaveBeenCalled();
});

test('reduces only an oversized request and retains both pairs, tool catalog and validator', async () => {
  const run = fixture();
  jest.mocked(buildTaskRequest).mockResolvedValue({ status: 'ready', request: run.small });
  expect(fitsAnalysisContext(run.offered)).toBe(false);
  const compact = await buildOverflowPortableResult(run.context, state, run.offered, input);
  expect(compact).toEqual({ tools: mockTools, messages: [...run.small.messages, ...mockFrames] });
  expect(compact && fitsAnalysisContext(compact)).toBe(true);
  expect(run.context.options.task.validateResult).toBe(run.validateResult);
  expect(run.validateResult).not.toHaveBeenCalled();
});

test('keeps oversized and nonmatching states on the original path', async () => {
  const run = fixture();
  jest.mocked(buildTaskRequest).mockResolvedValue({ status: 'ready', request: run.offered });
  expect(await buildOverflowPortableResult(run.context, state, run.offered, input)).toBeUndefined();
  expect(
    await buildOverflowPortableResult(run.context, { ...state, toolCalls: 1 }, run.offered, input),
  ).toBeUndefined();
  expect(
    await buildOverflowPortableResult(
      run.context,
      state,
      { ...run.offered, toolChoice: 'required' },
      input,
    ),
  ).toBeUndefined();
  expect(buildTaskRequest).toHaveBeenCalledTimes(1);
});

test.each([null, 32000])(
  'does not compact an exact remote request only because it exceeds the local window (%s)',
  async (window) => {
    const run = fixture(window);
    expect(fitsAnalysisContext(run.offered)).toBe(false);
    expect(
      await buildOverflowPortableResult(run.context, state, run.offered, input),
    ).toBeUndefined();
    expect(run.instructions).not.toHaveBeenCalled();
    expect(buildTaskRequest).not.toHaveBeenCalled();
  },
);
