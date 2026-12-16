import type { LanguageModelProvider } from '@orot/model-runtime';

/** Observe the real adapter handoff, not merely entry into a potentially waiting provider. */
export function observeOpeningReviewTransport(
  provider: LanguageModelProvider,
  observe?: () => void,
): LanguageModelProvider {
  if (!observe) return provider;
  let dispatched = false;
  const onTransportDispatch = () => {
    if (dispatched) return;
    dispatched = true;
    observe();
  };
  return {
    ...provider,
    generate: (request, options) => provider.generate(request, { ...options, onTransportDispatch }),
    ...(provider.stream
      ? {
          stream: (request, options) =>
            provider.stream!(request, { ...options, onTransportDispatch }),
        }
      : {}),
  };
}
