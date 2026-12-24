import type { LanguageModelRequest, LanguageModelResponse } from '@orot/model-runtime';
import type { RuntimeContext } from '../src/multiAgent/runtimeContext';
import type { WorkflowState } from '../src/multiAgent/state';
import { consumeNativeToolCall } from '../src/multiAgent/nativeTools';
import { boundedSearchFixture } from './multiAgent-standard-search-fixtures';

const original: LanguageModelRequest = {
  messages: [
    { role: 'system', content: 'private prior messages' },
    { role: 'user', content: 'private evidence and instructions' },
  ],
  responseFormat: { name: 'private_result', schema: { type: 'object' } },
};
export const response = (
  query: string,
  id = 'second',
  name = 'search_records',
): LanguageModelResponse => ({
  text: 'untrusted preview',
  finishReason: 'tool_calls',
  toolCalls: [{ name, id, arguments: { query } }],
});
export const rejected = response('   ', 'first');
export function fixture(remote = false, denied = false) {
  const run = boundedSearchFixture(true);
  const { execution, provider } = run.options;
  const controller = new AbortController();
  const onNativeToolDenial = jest.fn();
  const onTaskStreamEvent = jest.fn();
  const check = jest.fn((input) => input.query === 'same');
  const tool = { ...run.options.tools[0]!, nativeArgumentCorrection: () => check };
  const context: RuntimeContext<{ summary: string }> = {
    options: {
      ...run.options,
      request: 'Read the synthetic entry.',
      onNativeToolDenial,
      execution: {
        ...execution,
        remoteProcessing: remote,
        allowedScope: denied ? { sourceKinds: ['external_medical'] } : execution.allowedScope,
      },
      provider: {
        ...provider,
        capabilities: { ...provider.capabilities, processing: remote ? 'remote' : 'on-device' },
      },
      tools: [tool],
    },
    signal: controller.signal,
    timedOut: () => false,
    onTaskStreamEvent,
    currentEvidence: run.options.initialEvidence,
  };
  const state = {
    modelCalls: 1,
    toolCalls: 0,
    evidenceReferences: [],
    budget: execution.budget,
  } as unknown as WorkflowState;
  const consume = (reply = rejected, changes: Partial<WorkflowState> = {}) =>
    consumeNativeToolCall(context, { ...state, ...changes }, reply, false, original);
  return { consume, context, controller, check, state, onNativeToolDenial, onTaskStreamEvent };
}
