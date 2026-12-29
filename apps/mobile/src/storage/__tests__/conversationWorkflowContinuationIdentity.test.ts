// What may and may not change between a stopped question and its continuation.
import type { MultiAgentWorkflowOptions } from '@orot/agent-runtime';
import { continuationInput } from '../conversationWorkflowContinuationIdentity';

const options = {
  request: 'synthetic question',
  execution: { operationRunId: 'run' },
  tools: [],
  task: { id: 'synthetic', taskVersion: '1', systemPrompt: 'fixed' },
} as unknown as MultiAgentWorkflowOptions<unknown>;
const withTask = (task: object) =>
  continuationInput({ ...options, task: { ...options.task, ...task } });

test('recovery rules derived from the question are not compared', () => {
  expect(
    withTask({
      allowUnofferedToolRecovery: true,
      allowOptionalExternalFallback: () => true,
    }),
  ).toBe(continuationInput(options));
});

test.each([
  ['task text', () => withTask({ systemPrompt: 'changed' })],
  ['task version', () => withTask({ taskVersion: '2' })],
  [
    'question',
    () => continuationInput({ ...options, request: 'another question' }),
  ],
  [
    'context',
    () =>
      continuationInput({ ...options, context: { intent: 'possibilities' } }),
  ],
])('a changed %s still stops the continuation', (_name, changed) => {
  expect(changed()).not.toBe(continuationInput(options));
});
