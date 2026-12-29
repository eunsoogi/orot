import type { AppleFoundationModelsNativeBridge } from '@orot/provider-apple';

/** The native module answers a report as a stream that ends with the complete reply.
 * One scripted `generate` therefore describes both paths, failures included. */
export function streamFromComplete(
  bridge: Pick<AppleFoundationModelsNativeBridge, 'generate' | 'stream'>,
) {
  return jest
    .spyOn(bridge, 'stream')
    .mockImplementation(async function* (request, requestId, window) {
      try {
        yield {
          type: 'completed',
          response: await bridge.generate(request, requestId, window),
        };
      } catch (error) {
        const { code, message } = error as { code?: string; message: string };
        if (!code) throw error;
        yield { type: 'error', code, message };
      }
    });
}
