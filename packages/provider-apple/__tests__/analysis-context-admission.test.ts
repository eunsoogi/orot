import type { LanguageModelRequest } from '@orot/model-runtime';
import {
  AppleFoundationModelsProvider,
  appleNativeFailure,
  isAppleAnalysisContextNotReady,
  type AppleFoundationModelsNativeBridge,
  type AppleNativeStreamPacket,
} from '../src';
import { FakeNativeBridge } from './providerTestSupport';

const request = {
  messages: [{ role: 'user', content: 'Synthetic request' }],
  maxOutputTokens: 1024,
} satisfies LanguageModelRequest;

it('carries the context window beside the unchanged request only with a live native measuring capability', async () => {
  const native: AppleFoundationModelsNativeBridge = new FakeNativeBridge();
  const getAvailability = jest.spyOn(native, 'getAvailability');
  const generate = jest.spyOn(native, 'generate');
  getAvailability.mockResolvedValue({ status: 'available', nativeContextAdmission: true });
  const provider = new AppleFoundationModelsProvider(native);

  expect((await provider.generate(request, { analysisContextWindow: 4096 })).ok).toBe(true);
  expect(generate).toHaveBeenLastCalledWith(request, expect.any(String), 4096);

  getAvailability.mockResolvedValue({ status: 'available' });
  expect((await provider.generate(request, { analysisContextWindow: 4096 })).ok).toBe(false);
  expect(generate).toHaveBeenCalledTimes(1);

  expect((await provider.generate(request)).ok).toBe(true);
  expect(generate).toHaveBeenLastCalledWith(request, expect.any(String));
});

const nativeCapacityError = {
  code: 'CONTEXT_LIMIT_EXCEEDED',
  message: 'Synthetic native capacity guard',
};
const suspendedNativeCapacity = { ...nativeCapacityError, status: 'modelNotReady' as const };

it.each([
  ['on-device', 8192, true],
  ['on-device', undefined, false],
  ['on-device', 0, false],
  ['private-cloud-compute', 8192, false],
] as const)(
  'brands only bounded native admission for %s at %s; the public failure stays unchanged',
  async (route, analysisContextWindow, marked) => {
    const native: AppleFoundationModelsNativeBridge = new FakeNativeBridge();
    jest.spyOn(native, 'getAvailability').mockResolvedValue({
      status: 'available',
      contextWindowTokens: 8192,
      nativeContextAdmission: true,
    });
    jest.spyOn(native, 'generate').mockRejectedValue({
      ...nativeCapacityError,
      userInfo: { status: suspendedNativeCapacity.status },
    });
    jest.spyOn(native, 'stream').mockImplementation(async function* () {
      yield { type: 'error', ...suspendedNativeCapacity } satisfies AppleNativeStreamPacket;
    });
    const provider = new AppleFoundationModelsProvider(native, route);
    const generated = await provider.generate(request, { analysisContextWindow });
    const streamed = [];
    for await (const result of provider.stream(request, { analysisContextWindow }))
      streamed.push(result);
    expect(streamed).toHaveLength(1);
    for (const result of [generated, ...streamed]) {
      expect(result).toMatchObject({
        ok: false,
        error: { code: 'context_limit', retryable: false },
      });
      if (!result.ok) {
        expect(isAppleAnalysisContextNotReady(result.error)).toBe(marked);
        expect(isAppleAnalysisContextNotReady({ ...result.error })).toBe(false);
        expect(Object.keys(result.error).sort()).toEqual(['code', 'message', 'retryable']);
      }
    }
  },
);

it('the public generic mapper cannot mint a native readiness brand from metadata or prose', () => {
  expect(isAppleAnalysisContextNotReady(appleNativeFailure(suspendedNativeCapacity))).toBe(false);
  expect(
    isAppleAnalysisContextNotReady(
      appleNativeFailure({
        ...nativeCapacityError,
        message: 'modelNotReady',
      }),
    ),
  ).toBe(false);
});
