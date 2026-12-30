import { InMemoryFakeLanguageModelProvider } from '@orot/model-runtime';
import { callModelWithEvidence } from '../src/multiAgent/evidenceModelCall';
import { callModel } from '../src/multiAgent/modelCall';
import type { RuntimeContext } from '../src/multiAgent/runtimeContext';

jest.mock('../src/multiAgent/modelCall', () => ({
  ...jest.requireActual('../src/multiAgent/modelCall'),
  callModel: jest.fn().mockResolvedValue({
    status: 'response',
    response: { text: '', toolCalls: [], finishReason: 'complete' },
  }),
}));

function fixture() {
  const controller = new AbortController();
  const request = { messages: [{ role: 'user' as const, content: 'Synthetic input' }] };
  const context = {
    signal: controller.signal,
    timedOut: () => false,
    currentEvidence: { items: [], coverage: [], conflicts: [] },
    options: {
      provider: new InMemoryFakeLanguageModelProvider({ id: 'provider' }),
      execution: { remoteProcessing: false },
      consent: { authorize: async () => 'authorized' },
    },
  } as unknown as RuntimeContext<unknown>;
  return { controller, request, context };
}

beforeEach(() => jest.mocked(callModel).mockClear());

test('stream preparation completes with the actual input before the provider starts', async () => {
  const f = fixture();
  let finish!: () => void;
  let entered!: () => void;
  const preparationStarted = new Promise<void>((resolve) => {
    entered = resolve;
  });
  const barrier = jest.fn(
    () =>
      new Promise<void>((resolve) => {
        finish = resolve;
        entered();
      }),
  );
  const context = { ...f.context, beforeTaskStream: barrier };
  const pending = callModelWithEvidence(context, f.request, () => {});
  // Observe the actual preparation boundary rather than a fixed number of microtasks.
  await preparationStarted;
  expect(barrier).toHaveBeenCalledWith(
    expect.objectContaining({ request: f.request, evidence: f.context.currentEvidence }),
    f.controller.signal,
  );
  expect(callModel).not.toHaveBeenCalled();
  finish();
  await pending;
  expect(callModel).toHaveBeenCalledTimes(1);
});

test('failed or cancelled preparation prevents provider invocation', async () => {
  const f = fixture();
  await callModelWithEvidence(
    {
      ...f.context,
      beforeTaskStream: async () => {
        throw new Error('private error');
      },
    },
    f.request,
    () => {},
  );
  expect(callModel).not.toHaveBeenCalled();
  const pending = callModelWithEvidence(
    {
      ...fixture().context,
      signal: f.controller.signal,
      beforeTaskStream: () => new Promise<void>(() => {}),
    },
    f.request,
    () => {},
  );
  f.controller.abort();
  await pending;
  expect(callModel).not.toHaveBeenCalled();
});

test('consumers without a preparation callback retain the existing behavior', async () => {
  const f = fixture();
  await callModelWithEvidence(f.context, f.request, () => {});
  expect(callModel).toHaveBeenCalledTimes(1);
});

test('preparation still fences a call when no preview stream is exposed', async () => {
  const f = fixture();
  const barrier = jest.fn().mockRejectedValue(new Error('source unavailable'));
  await callModelWithEvidence({ ...f.context, beforeTaskStream: barrier }, f.request);
  expect(barrier).toHaveBeenCalled();
  expect(callModel).not.toHaveBeenCalled();
});

test('an input changed during preparation never reaches the provider', async () => {
  const f = fixture();
  const context = {
    ...f.context,
    beforeTaskStream: async () => {
      f.request.messages[0]!.content = 'Changed input';
    },
  };
  await callModelWithEvidence(context, f.request, () => {});
  expect(callModel).not.toHaveBeenCalled();
});
