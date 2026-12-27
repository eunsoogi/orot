import type { LanguageModelRequest } from '@orot/model-runtime';
import { appleFoundationModelsProvider } from '..';
import { openAppleDailyHandoff } from '../dailyHandoff';
import {
  isDailyAppleRequest,
  takeDailyAppleRequest,
} from '../dailyRequestBinding';
import * as apple from '../nativeBridge';

afterEach(() => jest.restoreAllMocks());

test('Daily graph uses the same native owner and cannot replay a wire', async () => {
  const bridge = apple.appleFoundationModelsNativeBridge;
  jest.spyOn(apple, 'dailyAppleProtection').mockReturnValue('7');
  const order: string[] = [];
  jest.spyOn(bridge, 'getAvailability').mockImplementation(async () => {
    order.push('available');
    return { status: 'available' };
  });
  const call = {
    id: 'synthetic-document-call',
    name: 'local-medical-documents',
    arguments: { query: 'synthetic page' },
  };
  let dispatches = 0;
  const generate = jest
    .spyOn(bridge, 'generate')
    .mockImplementation(async wire => {
      order.push('native');
      expect(takeDailyAppleRequest(wire)).toEqual({
        dailyOwner: 'synthetic-daily',
        dailyProtection: '7',
      });
      expect(takeDailyAppleRequest(wire)).toBeNull();
      return ++dispatches === 1
        ? { text: '', finishReason: 'tool_calls', toolCalls: [call] }
        : { text: '', finishReason: 'complete', toolCalls: [] };
    });
  const owner = new AbortController();
  const graph = new AbortController();
  const handoff = openAppleDailyHandoff(
    appleFoundationModelsProvider,
    'synthetic-daily',
  );
  if (!handoff) throw new Error('Missing Daily handoff.');
  const provider = handoff.forWorkflow(
    () => true,
    async signal => {
      expect(signal).toBe(owner.signal);
      order.push('reprove');
      return true;
    },
    owner,
  );
  expect(provider.capabilities).toBe(
    appleFoundationModelsProvider.capabilities,
  );
  expect(provider.stream).toBeDefined();
  const dispose = jest.fn(() => {
    order.push('release');
  });
  const options = {
    signal: graph.signal,
    nativeHandoffFence: async () => {
      order.push('upstream');
      return { current: () => true, dispose };
    },
  };
  const first: LanguageModelRequest = {
    messages: [{ role: 'user', content: 'Synthetic metadata.' }],
    tools: [
      {
        name: call.name,
        description: 'Synthetic document lookup',
        inputSchema: {
          type: 'object',
          properties: { query: { type: 'string' } },
        },
      },
    ],
  };
  await expect(provider.generate(first, options)).resolves.toMatchObject({
    ok: true,
  });
  expect(order).toEqual([
    'available',
    'upstream',
    'reprove',
    'native',
    'release',
  ]);
  const quote: LanguageModelRequest = {
    messages: [
      { role: 'assistant', content: '', toolCalls: [call] },
      {
        role: 'tool',
        toolCallId: call.id,
        result: { index: 0, quoteSelectionPending: true },
      },
      { role: 'user', content: 'Approved synthetic page text.' },
    ],
  };
  await expect(
    provider.generate(quote, {
      ...options,
      signal: new AbortController().signal,
    }),
  ).resolves.toMatchObject({ ok: false });
  await expect(provider.generate(quote, options)).resolves.toMatchObject({
    ok: true,
  });
  await expect(provider.generate(quote, options)).resolves.toMatchObject({
    ok: false,
  });
  expect(generate).toHaveBeenCalledTimes(2);
  expect(dispose).toHaveBeenCalledTimes(3);
  graph.abort();
  expect(owner.signal.aborted).toBe(true);
});

test('Daily graph withholds the native send if upstream ownership changes during source reproof', async () => {
  const bridge = apple.appleFoundationModelsNativeBridge;
  jest.spyOn(apple, 'dailyAppleProtection').mockReturnValue('7');
  jest
    .spyOn(bridge, 'getAvailability')
    .mockResolvedValue({ status: 'available' });
  const generate = jest.spyOn(bridge, 'generate');
  const handoff = openAppleDailyHandoff(
    appleFoundationModelsProvider,
    'synthetic-daily',
  );
  if (!handoff) throw new Error('Missing Daily handoff.');
  const owner = new AbortController();
  const graph = new AbortController();
  let current = true;
  const provider = handoff.forWorkflow(
    () => true,
    async () => {
      current = false;
      return true;
    },
    owner,
  );
  const dispose = jest.fn();
  const request: LanguageModelRequest = {
    messages: [{ role: 'user', content: 'Protected synthetic page.' }],
  };
  await expect(
    provider.generate(request, {
      signal: graph.signal,
      nativeHandoffFence: async () => ({ current: () => current, dispose }),
    }),
  ).resolves.toMatchObject({ ok: false });
  expect(generate).not.toHaveBeenCalled();
  expect(isDailyAppleRequest(request)).toBe(false);
  expect(dispose).toHaveBeenCalledTimes(1);
  graph.abort();
});

test('a streamed Daily reply uses the same owner and stops when ownership ends', async () => {
  const bridge = apple.appleFoundationModelsNativeBridge;
  jest.spyOn(apple, 'dailyAppleProtection').mockReturnValue('7');
  jest
    .spyOn(bridge, 'getAvailability')
    .mockResolvedValue({ status: 'available' });
  const cancel = jest.spyOn(bridge, 'cancel').mockImplementation(() => {});
  let current = true;
  const stream = jest
    .spyOn(bridge, 'stream')
    .mockImplementation(async function* (wire) {
      expect(takeDailyAppleRequest(wire)).toEqual({
        dailyOwner: 'synthetic-daily',
        dailyProtection: '7',
      });
      yield { type: 'snapshot', text: 'first' };
      current = false;
      yield { type: 'snapshot', text: 'first and protected' };
    });
  const handoff = openAppleDailyHandoff(
    appleFoundationModelsProvider,
    'synthetic-daily',
  );
  if (!handoff) throw new Error('Missing Daily handoff.');
  const owner = new AbortController();
  const graph = new AbortController();
  const provider = handoff.forWorkflow(
    () => current,
    async () => true,
    owner,
  );
  const request: LanguageModelRequest = {
    messages: [{ role: 'user', content: 'Protected synthetic page.' }],
  };
  const seen: unknown[] = [];
  for await (const event of provider.stream!(request, { signal: graph.signal }))
    seen.push(event);
  expect(seen).toEqual([
    { ok: true, value: { type: 'text_delta', text: 'first' } },
    expect.objectContaining({ ok: false }),
  ]);
  expect(cancel).toHaveBeenCalledTimes(1);
  // The same wire cannot be sent twice, and a retired owner sends nothing.
  for await (const event of provider.stream!(request, { signal: graph.signal }))
    expect(event).toMatchObject({ ok: false });
  expect(stream).toHaveBeenCalledTimes(1);
  graph.abort();
});
