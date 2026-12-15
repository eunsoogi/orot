import type { LanguageModelProvider } from '@orot/model-runtime';
import {
  APPLE_PCC_PROVIDER_ID,
  APPLE_PROVIDER_ID,
  AppleFoundationModelsProvider,
} from '@orot/provider-apple';

/** Proves a fresh source witness at the adapter's last synchronous native
 * handoff. Returning nothing stops the request before it leaves the adapter. */
export type NativeHandoffFence = () => Promise<
  { current(): boolean; dispose(): void } | undefined
>;

/**
 * How an adapter can hold a fresh source witness at its innermost native
 * handoff. `fenced`: an instance of the Apple adapter class accepts the
 * fence, including its on-device subclass and separately constructed instances.
 * `refused`: the id belongs to a fenced adapter, but this object is a wrapper
 * or copy that cannot honor the fence, so it must not be used. Nothing: the
 * adapter has no native fence and the caller checks before dispatch.
 */
export function nativeHandoffFence(provider: LanguageModelProvider):
  | {
      readonly kind: 'fenced';
      withFence(fence: NativeHandoffFence): LanguageModelProvider;
    }
  | { readonly kind: 'refused' }
  | undefined {
  if (
    provider.id !== APPLE_PROVIDER_ID &&
    provider.id !== APPLE_PCC_PROVIDER_ID
  )
    return;
  if (!(provider instanceof AppleFoundationModelsProvider))
    return { kind: 'refused' };
  return {
    kind: 'fenced',
    withFence: fence => ({
      ...provider,
      generate: (request, options) =>
        provider.generate(request, { ...options, nativeHandoffFence: fence }),
      stream: (request, options) =>
        provider.stream(request, { ...options, nativeHandoffFence: fence }),
    }),
  };
}
