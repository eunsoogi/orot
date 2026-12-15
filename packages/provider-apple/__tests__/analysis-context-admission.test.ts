import type { LanguageModelRequest } from '@orot/model-runtime';
import { AppleFoundationModelsProvider, type AppleFoundationModelsNativeBridge } from '../src';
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
