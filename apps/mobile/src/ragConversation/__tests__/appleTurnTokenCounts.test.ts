import type { ContextTokenPiece } from '@orot/model-runtime';
import { NativeModules } from 'react-native';
import {
  createAppleTurnNativeModule,
  trackAppleSerializer,
} from '../testSupport/appleConversationTurns/appleTurnNativeModule';
import { checkAppleTurnCounts } from '../testSupport/appleConversationTurns/appleTurnCountCheck';
import { scriptedTransport } from '../testSupport/appleConversationTurns/appleTurnScriptedTransport';
import { spawnAppleTurnHost } from '../testSupport/appleConversationTurns/appleTurnTransport';

// Replace only the child process. Exercise the app wrapper, module, JSON lines
// and reply correlation even on CI machines without Foundation Models.
jest.mock('node:child_process', () => ({
  ...jest.requireActual('node:child_process'),
  spawn: jest.fn(),
}));

function connectedHost() {
  const { spawn } = require('node:child_process') as { spawn: jest.Mock };
  const sent: { id: string; op: string; pieces: ContextTokenPiece[] }[] = [];
  let receive: (text: string) => void;
  spawn.mockReturnValueOnce({
    stdin: { write: (line: string) => sent.push(JSON.parse(line)) },
    stdout: {
      on: (_event: string, listener: typeof receive) => {
        receive = listener;
      },
    },
    on: jest.fn(),
  });
  const transport = spawnAppleTurnHost('synthetic-host');
  return {
    sent,
    transport,
    reply(index: number, data: object) {
      receive(JSON.stringify({ id: sent[index]!.id, ...data }) + '\n');
    },
  };
}

test('isolates concurrent native count batches, keeps piece order and forwards the rejected batch only', async () => {
  const host = connectedHost();
  const native = createAppleTurnNativeModule(host.transport);
  const previous = NativeModules.AppleFoundationModelsModule;
  NativeModules.AppleFoundationModelsModule = native.module;
  try {
    const { appleContextTokenCounter: counter } =
      require('../../providers/apple/contextTokenCounter') as typeof import('../../providers/apple/contextTokenCounter');
    const pieces = counter.requestPieces({
      messages: [{ role: 'user', content: '합성 기록을 확인해 주세요.' }],
      tools: [
        {
          name: 'lookup',
          description: 'Read a synthetic record.',
          inputSchema: { type: 'object', properties: {} },
        },
      ],
      responseFormat: {
        name: 'SyntheticResult',
        schema: {
          type: 'object',
          properties: { answer: { type: 'string' } },
          required: ['answer'],
        },
      },
    });
    expect(pieces.map(piece => piece.kind)).toEqual([
      'prompt',
      'instructions',
      'tools',
      'schema',
    ]);
    const subset = [pieces[3]!, pieces[0]!, pieces[3]!];
    const results = Promise.allSettled([
      counter.countPieces(pieces),
      counter.countPieces([pieces[1]!]),
      counter.countPieces(subset),
    ]);
    expect(host.sent.map(call => call.op)).toEqual([
      'countTokens',
      'countTokens',
      'countTokens',
    ]);
    expect(new Set(host.sent.map(call => call.id)).size).toBe(3);
    expect(host.sent.map(call => call.pieces)).toEqual([
      pieces,
      [pieces[1]],
      subset,
    ]);
    const error = {
      code: 'APPLE_MODEL_UNAVAILABLE',
      status: 'unavailable',
      message: 'Unavailable.',
    };
    host.reply(2, { result: [59, 11, 59] });
    host.reply(1, { error });
    host.reply(0, { result: [11, 43, 72, 59] });
    expect(await results).toEqual([
      { status: 'fulfilled', value: [11, 43, 72, 59] },
      { status: 'rejected', reason: expect.objectContaining(error) },
      { status: 'fulfilled', value: [59, 11, 59] },
    ]);
    expect(native.counting()).toEqual({ calls: 3, pieces: 8, failed: 1 });
    expect(native.take()).toEqual([]);
    expect(native.counting()).toEqual({ calls: 0, pieces: 0, failed: 0 });
    const drained = host.transport.drain();
    host.reply(3, { result: { requests: [] } });
    await expect(drained).resolves.toEqual([]);
  } finally {
    NativeModules.AppleFoundationModelsModule = previous;
  }
});

test('verifies the SDK inputs after timing without charging a second generation', async () => {
  const { transport, payloads } = scriptedTransport();
  const native = createAppleTurnNativeModule(transport);
  const { appleRequestPieces } =
    require('../../providers/apple/contextTokenCounter') as typeof import('../../providers/apple/contextTokenCounter');
  const { serializeAppleRequest } = trackAppleSerializer(
    jest.requireActual('../../providers/apple/serializeRequest'),
  );
  const source = {
    messages: [{ role: 'user' as const, content: '합성 입력입니다.' }],
  };
  const pieces = appleRequestPieces(source);
  const count = jest
    .spyOn(transport, 'countTokens')
    .mockResolvedValue([3, 5, 1]);
  const counter = {
    requestPieces: appleRequestPieces,
    countPieces: native.module.countTokens,
  };
  await counter.countPieces(pieces);
  await native.module.generate(serializeAppleRequest(source), 'one');
  const generations = await transport.drain();
  expect(generations).toHaveLength(1);
  await expect(
    checkAppleTurnCounts(native, counter, generations),
  ).resolves.toEqual({
    packing: { calls: 1, pieces: 3, failed: 0 },
    verifiedGenerations: 1,
  });
  expect(count).toHaveBeenLastCalledWith(pieces);
  const invalid = {
    ...generations[0]!,
    usage: { input: 6, cached: 7, output: 1, reasoning: 0 },
  };
  await expect(
    checkAppleTurnCounts(native, counter, [invalid]),
  ).rejects.toThrow('Invalid SDK usage');
  count.mockResolvedValueOnce([5, 3, 1]);
  await expect(
    checkAppleTurnCounts(native, counter, generations),
  ).rejects.toThrow('prompt tokens');
  count.mockResolvedValueOnce([3, 5]);
  await expect(
    checkAppleTurnCounts(native, counter, generations),
  ).rejects.toThrow('different token count pieces');
  expect(payloads).toHaveLength(1);
  expect(native.take()).toHaveLength(1);
  expect(native.source('one')).toBeUndefined();
  await expect(transport.drain()).resolves.toEqual([]);
});
