import { eitherAbortSignal } from '../src';

/** An AbortSignal whose listener count the test can read. */
function countedSignal() {
  const controller = new AbortController();
  let listeners = 0;
  const signal = controller.signal;
  const add = signal.addEventListener.bind(signal);
  const remove = signal.removeEventListener.bind(signal);
  const seen = new Set<unknown>();
  signal.addEventListener = ((type: string, listener: unknown, options?: unknown) => {
    if (!seen.has(listener)) listeners += 1;
    seen.add(listener);
    add(type as 'abort', listener as EventListener, options as AddEventListenerOptions);
  }) as typeof signal.addEventListener;
  signal.removeEventListener = ((type: string, listener: unknown) => {
    if (seen.delete(listener)) listeners -= 1;
    remove(type as 'abort', listener as EventListener);
  }) as typeof signal.removeEventListener;
  return { controller, signal, listeners: () => listeners };
}

test('a missing input returns the other signal unchanged', () => {
  const only = new AbortController().signal;
  expect(eitherAbortSignal(only, undefined).signal).toBe(only);
  expect(eitherAbortSignal(undefined, only).signal).toBe(only);
  expect(eitherAbortSignal().signal).toBeUndefined();
});

test('aborts when either input aborts', () => {
  for (const which of [0, 1]) {
    const inputs = [new AbortController(), new AbortController()];
    const linked = eitherAbortSignal(inputs[0]!.signal, inputs[1]!.signal);
    expect(linked.signal?.aborted).toBe(false);
    inputs[which]!.abort();
    expect(linked.signal?.aborted).toBe(true);
  }
});

test('release on a normal end removes the listeners from both inputs', () => {
  const run = countedSignal();
  const call = countedSignal();
  const linked = eitherAbortSignal(run.signal, call.signal);
  expect([run.listeners(), call.listeners()]).toEqual([1, 1]);
  linked.release();
  linked.release();
  expect([run.listeners(), call.listeners()]).toEqual([0, 0]);
  // A later run abort no longer reaches the finished request.
  run.controller.abort();
  expect(linked.signal?.aborted).toBe(false);
});

test('an abort also removes the listeners', () => {
  const run = countedSignal();
  const call = countedSignal();
  const linked = eitherAbortSignal(run.signal, call.signal);
  call.controller.abort();
  expect(linked.signal?.aborted).toBe(true);
  expect([run.listeners(), call.listeners()]).toEqual([0, 0]);
});
