import { providerSuccess } from '@orot/model-runtime';
import {
  runMultiAgentWorkflow,
  type MultiAgentProgressEvent,
  type MultiAgentResponderStreamEvent,
} from '../src';
import {
  delta,
  providerCut,
  finished,
  replyWorkflow,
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

async function run(replies: readonly Reply[], conversation?: boolean) {
  const workflow = replyWorkflow(replies, conversation);
  const events: MultiAgentResponderStreamEvent[] = [];
  const progress: MultiAgentProgressEvent[] = [];
  const result = await runMultiAgentWorkflow(workflow.options, {
    onTaskStreamEvent: (event) => events.push(event),
    onProgress: (event) => progress.push(event),
  });
  return { ...workflow, result, events, progress, seen: screens(events) };
}

test('repeats a genuine provider cut once with the same request', async () => {
  const turn = await run([providerCut('first'), finished('valid')]);
  expect(turn.result).toMatchObject({ status: 'result', value: 'valid' });
  expect(turn.requests).toHaveLength(2);
  expect(turn.requests[1]).toEqual(turn.requests[0]);
  expect(turn.sent[0]).toBe(2);
  expect(turn.stopped).toEqual([0, 1]);
  expect(turn.executions.map((options) => [options?.conversationReply, options?.repeated])).toEqual(
    [
      [true, undefined],
      [true, true],
    ],
  );
});

test.each([160, 161, 50000])('a completed reply of %s bytes is not rewritten', async (bytes) => {
  const last = finished('valid').at(-1)!;
  if (!last.ok || last.value.type !== 'completed') throw new Error('Expected a reply');
  const text = last.value.response.text.padEnd(bytes);
  const response = { ...last.value.response, text };
  const turn = await run([[delta(text), providerSuccess({ type: 'completed', response })]]);
  expect(turn.result).toMatchObject({ status: 'result', value: 'valid' });
  expect(turn.requests).toHaveLength(1);
});

test('ends with an output limit failure after a second cut reply', async () => {
  const turn = await run([providerCut('first'), providerCut('second'), finished('valid')]);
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
  const { options } = replyWorkflow([]);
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
  const workflow = replyWorkflow([providerCut('first'), finished('valid')]);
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
  const { progress } = await run([providerCut('first'), finished('valid')]);
  expect(progress).toContainEqual(
    expect.objectContaining({ type: 'model_started', phase: 'revised_response' }),
  );
});

test.each([
  ['cut, then uncited', [providerCut('first'), uncited('valid')], 'invalid_output'],
  ['uncited, then cut', [uncited('valid'), providerCut('second')], 'unavailable'],
])('one answer gets one extra request: %s', async (_, replies, status) => {
  const { result, requests } = await run([...replies, finished('valid')]);
  expect(result.status).toBe(status);
  expect(requests).toHaveLength(2);
});

test('a completed reply is not changed or repeated', async () => {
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
  const { result, requests } = await run([[cut], [cut]]);
  expect(result).toMatchObject({ providerErrorCode: 'output_length_limit' });
  expect(requests).toHaveLength(2);
});

test('without a conversation reply marker an auxiliary workflow retains context refusal', async () => {
  const { result, requests, executions } = await run(
    [[delta('{"type":'), windowFull], finished('valid')],
    false,
  );
  expect(result).toMatchObject({ providerErrorCode: 'context_limit' });
  expect(requests).toHaveLength(1);
  expect(executions[0]).not.toHaveProperty('conversationReply');
});
