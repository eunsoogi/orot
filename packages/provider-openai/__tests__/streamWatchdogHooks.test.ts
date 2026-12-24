import { expect, it } from '@jest/globals';
import { createChatGPTPlanProvider } from '../src';
import { baseRequest, FakeBridge } from './providerTestSupport';

/** Counts the abort listeners that stay on a signal. */
function counted() {
  const controller = new AbortController();
  const signal = controller.signal;
  const live = new Set<unknown>();
  const add = signal.addEventListener.bind(signal);
  const remove = signal.removeEventListener.bind(signal);
  signal.addEventListener = ((
    type: 'abort',
    listener: EventListener,
    options?: AddEventListenerOptions,
  ) => {
    live.add(listener);
    add(type, listener, options);
  }) as typeof signal.addEventListener;
  signal.removeEventListener = ((type: 'abort', listener: EventListener) => {
    live.delete(listener);
    remove(type, listener);
  }) as typeof signal.removeEventListener;
  return { controller, signal, listeners: () => live.size };
}

function provider(bridge: FakeBridge) {
  return createChatGPTPlanProvider({
    bridge,
    issuedClientID: 'issued-client',
    model: { slug: 'gpt-test', displayName: 'Test model' },
    requestIDFactory: () => 'request-1',
  });
}

it('a throwing progress callback cannot break the stream', async () => {
  const bridge = new FakeBridge(async (requestId, target) => {
    target.emit({ requestId, type: 'progress', kind: 'reasoning' });
    target.emit({ requestId, type: 'progress', kind: 'tool_arguments' });
    target.emit({ requestId, type: 'completed', text: 'Done' });
  });
  const calls: string[] = [];
  const events = [];
  for await (const result of provider(bridge).stream!(baseRequest, {
    onTransportDispatch: () => {
      calls.push('handoff');
    },
    onProgress: (kind) => {
      calls.push(kind);
      throw new Error('observer failed');
    },
  }))
    events.push(result);
  expect(calls).toEqual(['handoff', 'reasoning', 'tool_arguments']);
  expect(events.at(-1)).toMatchObject({ ok: true, value: { type: 'completed' } });
  expect(bridge.cancelled).toEqual([]);
});

it('a finished watched request releases its run and call signal listeners', async () => {
  const bridge = new FakeBridge(async (requestId, target) => {
    target.emit({ requestId, type: 'completed', text: 'Done' });
  });
  const run = counted();
  const call = counted();
  const events = [];
  for await (const result of provider(bridge).stream!(baseRequest, {
    signal: run.signal,
    callSignal: call.signal,
  }))
    events.push(result);
  expect(events.at(-1)).toMatchObject({ ok: true, value: { type: 'completed' } });
  expect([run.listeners(), call.listeners()]).toEqual([0, 0]);
  // A later Stop of the run no longer reaches the finished request.
  run.controller.abort();
  expect(bridge.cancelled).toEqual([]);
});
