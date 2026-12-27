import { providerSuccess } from '@orot/model-runtime';
import {
  replyOutputLimit,
  runMultiAgentWorkflow,
  type MultiAgentProgressEvent,
  type MultiAgentResponderStreamEvent,
} from '../src';
import {
  LIMIT,
  delta,
  endless,
  finished,
  limitedWorkflow,
  uncited,
  windowFull,
  type Reply,
} from './replyOutputLimitFixture';
import { createTaskTextObserver } from '../src/multiAgent/taskTextObserver';

/** What a person sees after each stream event, as the app applies them. */
const screens = (events: readonly MultiAgentResponderStreamEvent[]) => {
  let screen = '';
  return events.map((event) => {
    if (event.type === 'started') screen = event.keepsDraft ? screen : '';
    if (event.type === 'text_delta') screen += event.text;
    if (event.type === 'text_snapshot') screen = event.text;
    return screen;
  });
};

async function run(replies: readonly Reply[], limit?: number | null) {
  const workflow = limitedWorkflow(replies, limit);
  const events: MultiAgentResponderStreamEvent[] = [];
  const progress: MultiAgentProgressEvent[] = [];
  const result = await runMultiAgentWorkflow(workflow.options, {
    onTaskStreamEvent: (event) => events.push(event),
    onProgress: (event) => progress.push(event),
  });
  return { ...workflow, result, events, progress, seen: screens(events) };
}

test.each([
  [8192, 1024],
  [8191, 1023],
  [200_000, 25_000],
  [undefined, 4096],
  // A window too small to share is no declaration.
  [0, 4096],
])('a window of %s allows %s tokens', (window, limit) => {
  expect(replyOutputLimit(window)).toBe(limit);
});

test('stops an endless reply at the limit and sends the same request once more', async () => {
  const turn = await run([endless('first'), finished('valid')]);
  expect(turn.result).toMatchObject({ status: 'result', value: 'valid' });
  expect(turn.requests).toHaveLength(2);
  expect(turn.requests[1]).toEqual(turn.requests[0]);
  // The fourth event passes five bytes for each of the 32 tokens. The model is stopped.
  expect(turn.sent[0]).toBe(4);
  expect(turn.stopped).toEqual([0, 1]);
  expect(turn.executions.map((options) => [options?.replyOutputLimit, options?.repeated])).toEqual([
    [LIMIT, undefined],
    [LIMIT, true],
  ]);
});

test.each([
  [5 * LIMIT, 1],
  [5 * LIMIT + 1, 2],
])('a reply of %s bytes needs %s requests', async (bytes, requests) => {
  const last = finished('valid').at(-1)!;
  if (!last.ok || last.value.type !== 'completed') throw new Error('Expected a reply');
  const text = last.value.response.text.padEnd(bytes);
  const response = { ...last.value.response, text };
  const turn = await run([[delta(text), providerSuccess({ type: 'completed', response })]]);
  expect(turn.result).toMatchObject({ status: 'result', value: 'valid' });
  expect(turn.requests).toHaveLength(requests);
});

test('ends with an output limit failure after a second cut reply', async () => {
  const turn = await run([endless('first'), endless('second'), finished('valid')]);
  expect(turn.result).toMatchObject({
    status: 'unavailable',
    providerErrorCode: 'output_length_limit',
  });
  expect(turn.requests).toHaveLength(2);
  expect(JSON.stringify(turn.result)).not.toMatch(/first|second/u);
});

test('never asks again when the window filled, even during a reply', async () => {
  const during = await run([[delta('{"type":'), windowFull], finished('valid')]);
  expect(during.result).toMatchObject({
    status: 'unavailable',
    providerErrorCode: 'context_limit',
  });
  expect(during.requests).toHaveLength(1);
  const before = await run([[windowFull], finished('valid')]);
  expect(before.result).toMatchObject({ providerErrorCode: 'context_limit' });
  expect(before.requests).toHaveLength(1);
});

test('keeps the shown text until the second reply shows its own', async () => {
  const { seen, events, result } = await run([uncited('first'), finished('valid')]);
  expect(result.status).toBe('result');
  expect(events.filter((event) => event.type === 'started')).toEqual([
    { type: 'started' },
    { type: 'started', keepsDraft: true },
  ]);
  // The first text of the second reply takes its place in one step.
  expect(seen).toEqual(['', 'first', 'first', 'valid']);
});

test('keeps the text of a cut reply that was already on the screen', () => {
  const events: MultiAgentResponderStreamEvent[] = [];
  const { options } = limitedWorkflow([]);
  const observe = createTaskTextObserver(
    {
      options,
      signal: new AbortController().signal,
      onTaskStreamEvent: (event: MultiAgentResponderStreamEvent) => events.push(event),
    } as never,
    {} as never,
  )!;
  observe({ type: 'text_delta', text: '{"type":"result","value":"first' });
  observe.restart!();
  observe({ type: 'text_delta', text: '{"type":' });
  expect(screens(events)).toEqual(['first']);
  observe({ type: 'text_delta', text: '"result","value":"val' });
  observe({ type: 'text_delta', text: 'id' });
  expect(screens(events)).toEqual(['first', 'val', 'valid']);
});

test('keeps the layout outline of a cut reply until the second one has its own', async () => {
  const workflow = limitedWorkflow([endless('first'), finished('valid')]);
  const outlines: unknown[] = [];
  const layout = { kind: 'list', slots: 1 };
  const { provider, execution, task } = workflow.options;
  const plan = { ...provider, id: 'chatgpt-plan:synthetic' };
  await runMultiAgentWorkflow(
    {
      ...workflow.options,
      provider: plan,
      execution: { ...execution, providerId: plan.id },
      task: {
        ...task,
        projectStreamedLayout: (raw) => (raw.includes('"value"') ? (layout as never) : undefined),
      },
    },
    {
      onTaskStreamEvent: (event) => {
        if (event.type === 'layout_skeleton') outlines.push(event.layout);
      },
    },
  );
  expect(workflow.requests).toHaveLength(2);
  expect(outlines[0]).toEqual(layout);
  expect(outlines).not.toContain(undefined);
});

test('tells the person that the reply is being written again', async () => {
  const { progress } = await run([endless('first'), finished('valid')]);
  expect(progress).toContainEqual(
    expect.objectContaining({ type: 'model_started', phase: 'revised_response' }),
  );
});

test.each([
  ['cut, then uncited', [endless('first'), uncited('valid')], 'invalid_output'],
  ['uncited, then cut', [uncited('valid'), endless('second')], 'unavailable'],
])('one answer gets one extra request: %s', async (_, replies, status) => {
  const { result, requests } = await run([...replies, finished('valid')]);
  expect(result.status).toBe(status);
  expect(requests).toHaveLength(2);
});

test('a reply within the limit is not changed or repeated', async () => {
  const { requests, events } = await run([finished('valid')]);
  expect(requests).toHaveLength(1);
  expect(events[0]).toEqual({ type: 'started' });
});

test('a completed reply that its provider cut is never an answer', async () => {
  const complete = finished('valid').at(-1)!;
  if (!complete.ok || complete.value.type !== 'completed') throw new Error('Expected a reply');
  const cut = providerSuccess({
    ...complete.value,
    response: { ...complete.value.response, finishReason: 'length_limit' as const },
  });
  const { result, requests } = await run([[cut], [cut]], 10_000);
  expect(result).toMatchObject({ providerErrorCode: 'output_length_limit' });
  expect(requests).toHaveLength(2);
});

test('without a limit the workflow behaves as before', async () => {
  const { result, requests, executions } = await run(
    [[delta('{"type":'), windowFull], finished('valid')],
    null,
  );
  expect(result).toMatchObject({ providerErrorCode: 'context_limit' });
  expect(requests).toHaveLength(1);
  expect(executions[0]).not.toHaveProperty('replyOutputLimit');
});
