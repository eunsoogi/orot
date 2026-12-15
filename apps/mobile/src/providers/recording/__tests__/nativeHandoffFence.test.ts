import { AppleFoundationModelsProvider } from '@orot/provider-apple';
import { FakeNativeBridge } from '../../../../../../packages/provider-apple/__tests__/providerTestSupport';
import { providerSuccess } from '@orot/model-runtime';
import type { LanguageModelProvider } from '@orot/model-runtime';
import {
  appleFoundationModelsProvider,
  applePrivateCloudComputeProvider,
} from '../../apple';
import { testOnDeviceProvider } from '../../testSupport/testOnDeviceProvider';
import { nativeHandoffFence } from '../nativeHandoffFence';
import { guardSelectedRecordingProvider } from '../../../aiFeatures/integration/selectedRecordingProvider';

const request = {
  messages: [
    { role: 'user' as const, content: 'synthetic recording question' },
  ],
};

function testRemoteProvider() {
  const generate = jest.fn(async () =>
    providerSuccess({
      text: 'synthetic',
      toolCalls: [],
      finishReason: 'complete' as const,
    }),
  );
  const provider: LanguageModelProvider = {
    kind: 'language-model',
    id: 'test-remote-recording-model',
    displayName: 'Test remote recording model',
    capabilities: {
      inputTypes: ['text'],
      streaming: false,
      structuredOutput: false,
      toolCalling: true,
    },
    generate,
  };
  return { provider, generate };
}

function witness(current: boolean) {
  const dispose = jest.fn();
  return { witness: { current: () => current, dispose }, dispose };
}

/** A wrapper or copy keeps the stock id but is not the fenced instance. */
function copiedStockAdapter() {
  const generate = jest.fn(appleFoundationModelsProvider.generate);
  const copy: LanguageModelProvider = {
    kind: appleFoundationModelsProvider.kind,
    id: appleFoundationModelsProvider.id,
    displayName: appleFoundationModelsProvider.displayName,
    capabilities: appleFoundationModelsProvider.capabilities,
    generate,
  };
  return { copy, generate };
}

test('the native fence recognizes the Apple adapter class and rejects plain copies', () => {
  expect(nativeHandoffFence(appleFoundationModelsProvider)?.kind).toBe(
    'fenced',
  );
  expect(nativeHandoffFence(applePrivateCloudComputeProvider)?.kind).toBe(
    'fenced',
  );
  expect(nativeHandoffFence(copiedStockAdapter().copy)).toEqual({
    kind: 'refused',
  });
  expect(nativeHandoffFence(testOnDeviceProvider())).toBeUndefined();
  expect(nativeHandoffFence(testRemoteProvider().provider)).toBeUndefined();
});

test.each(['on-device', 'private-cloud-compute'] as const)(
  'a separate genuine %s adapter accepts the fence without singleton identity',
  route => {
    const separate = new AppleFoundationModelsProvider(
      new FakeNativeBridge(),
      route,
    );
    expect(separate).not.toBe(appleFoundationModelsProvider);
    expect(separate).not.toBe(applePrivateCloudComputeProvider);
    expect(nativeHandoffFence(separate)?.kind).toBe('fenced');
  },
);

test('a copied fenced adapter never dispatches a timestamp-held recording turn', async () => {
  const { copy, generate } = copiedStockAdapter();
  const stock = jest.spyOn(appleFoundationModelsProvider, 'generate');
  const held = witness(true);
  const guarded = guardSelectedRecordingProvider(
    copy,
    async () => true,
    () => true,
    async () => held.witness,
  );
  const result = await guarded.generate(request);
  expect(result.ok).toBe(false);
  expect(generate).not.toHaveBeenCalled();
  expect(stock).not.toHaveBeenCalled();
});

describe.each([
  ['test-only remote', () => testRemoteProvider()],
  [
    'test-only on-device',
    () => {
      const provider = testOnDeviceProvider();
      return { provider, generate: jest.spyOn(provider, 'generate') };
    },
  ],
])('%s provider without a native fence', (_name, make) => {
  test('dispatches once while the held recording witness is current', async () => {
    const { provider, generate } = make();
    const held = witness(true);
    const guarded = guardSelectedRecordingProvider(
      provider,
      async () => true,
      () => true,
      async () => held.witness,
    );
    const result = await guarded.generate(request);
    expect(result.ok).toBe(true);
    expect(generate).toHaveBeenCalledTimes(1);
    expect(held.dispose).toHaveBeenCalledTimes(1);
  });

  test.each([
    ['the held witness is stale', true, false],
    ['the protected source changed', false, true],
  ])('dispatches nothing when %s', async (_case, source, fresh) => {
    const { provider, generate } = make();
    const held = witness(fresh);
    const guarded = guardSelectedRecordingProvider(
      provider,
      async () => source,
      () => true,
      async () => held.witness,
    );
    const result = await guarded.generate(request);
    expect(result.ok).toBe(false);
    expect(generate).not.toHaveBeenCalled();
    expect(held.dispose).toHaveBeenCalled();
  });
});
