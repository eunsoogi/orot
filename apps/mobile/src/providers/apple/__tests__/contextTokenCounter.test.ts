import type { LanguageModelRequest } from '@orot/model-runtime';
import { NativeModules } from 'react-native';
import {
  appleContextTokenCounter,
  appleRequestPieces,
} from '../contextTokenCounter';
import { bindDailyAppleRequest } from '../dailyRequestBinding';
import { serializeAppleRequest } from '../serializeRequest';
import {
  APPLE_PCC_PROVIDER_ID,
  AppleOnDeviceFoundationModelsProvider,
} from '@orot/provider-apple';
import {
  appleFoundationModelsProvider,
  applePrivateCloudComputeProvider,
} from '..';

const tool = {
  name: 'synthetic_record_search',
  description: 'Search synthetic records.',
  inputSchema: {
    type: 'object',
    properties: { query: { type: 'string' } },
    required: ['query'],
  },
};
const plain: LanguageModelRequest = {
  messages: [
    { role: 'system', content: 'Synthetic task guidance.' },
    { role: 'user', content: '합성 질문입니다.' },
  ],
  maxOutputTokens: 1024,
};
const structured: LanguageModelRequest = {
  ...plain,
  responseFormat: {
    name: 'answer',
    schema: {
      type: 'object',
      properties: { text: { type: 'string' } },
      required: ['text'],
    },
  },
};

test('measures the exact prompt and instructions the guided session sends', () => {
  for (const request of [plain, structured]) {
    const wire = serializeAppleRequest(request);
    expect(appleRequestPieces(request)).toEqual([
      { kind: 'prompt', text: wire.prompt },
      { kind: 'instructions', text: wire.instructions },
      { kind: 'tools', value: [] },
      ...(wire.schema ? [{ kind: 'schema', value: wire.schema }] : []),
    ]);
  }
  expect(appleRequestPieces(plain)).toHaveLength(3);
});

test('measures registered tools with the short instructions the tool session selects', () => {
  const optional = { ...structured, tools: [tool] };
  const wire = serializeAppleRequest(optional);
  expect(wire.instructions).not.toBe(wire.nativeToolInstructions);
  expect(appleRequestPieces(optional)).toEqual([
    { kind: 'prompt', text: wire.prompt },
    { kind: 'instructions', text: wire.nativeToolInstructions },
    { kind: 'tools', value: wire.nativeTools },
    { kind: 'schema', value: wire.nativeResponseSchema },
  ]);
  const required = { ...plain, tools: [tool], toolChoice: 'required' as const };
  const [, instructions, , schema] = appleRequestPieces(required);
  expect(instructions).toEqual({
    kind: 'instructions',
    text:
      serializeAppleRequest(required).nativeToolInstructions +
      '\nCall exactly one provided tool before responding. After receiving its result, acknowledge completion only.',
  });
  expect(schema).toEqual({
    kind: 'schema',
    value: {
      kind: 'object',
      name: 'ToolAcknowledgement',
      properties: [{ name: 'acknowledged', schema: { kind: 'boolean' } }],
    },
  });
});

test('keeps full instructions when the inventory differs, and a daily request on the tool session', () => {
  const unnamed = { ...plain, tools: [{ ...tool, description: ' ' }] };
  expect(appleRequestPieces(unnamed)[1]).toEqual({
    kind: 'instructions',
    text: serializeAppleRequest(unnamed).instructions,
  });
  const daily = { ...structured };
  bindDailyAppleRequest(daily, 'owner', '1');
  expect(appleRequestPieces(daily).at(-1)).toEqual({
    kind: 'schema',
    value: serializeAppleRequest(daily).nativeResponseSchema,
  });
});

test('counts through the module wrapper and fails without the method', async () => {
  const original = NativeModules.AppleFoundationModelsModule;
  const countTokens = jest.fn(async () => [7, 46, 1]);
  const pieces = appleRequestPieces(plain);
  try {
    for (const [module, counted] of [
      [{ countTokens }, true],
      [{}, false],
    ] as const) {
      NativeModules.AppleFoundationModelsModule = module;
      await jest.isolateModulesAsync(async () => {
        const { appleContextTokenCounter: counter } =
          require('../contextTokenCounter') as typeof import('../contextTokenCounter');
        const result = counter.countPieces(pieces);
        if (counted) await expect(result).resolves.toEqual([7, 46, 1]);
        else await expect(result).rejects.toThrow('unavailable');
      });
    }
    expect(countTokens).toHaveBeenCalledTimes(1);
    expect(countTokens).toHaveBeenCalledWith(pieces);
  } finally {
    NativeModules.AppleFoundationModelsModule = original;
  }
});

test('offers native counts only on the on-device provider', () => {
  expect(appleFoundationModelsProvider).toBeInstanceOf(
    AppleOnDeviceFoundationModelsProvider,
  );
  expect(appleFoundationModelsProvider.contextTokenCounter).toBe(
    appleContextTokenCounter,
  );
  expect(applePrivateCloudComputeProvider.id).toBe(APPLE_PCC_PROVIDER_ID);
  expect(applePrivateCloudComputeProvider).not.toHaveProperty(
    'contextTokenCounter',
  );
});
