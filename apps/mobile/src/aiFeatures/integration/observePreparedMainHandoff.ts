import type {
  LanguageModelExecutionOptions,
  LanguageModelProvider,
} from '@orot/model-runtime';

/** Prepared-preview cleanup is ancillary, and one failing attempt is enough. */
export function onceAncillaryRetirement(retire: () => void): () => void {
  let attempted = false;
  return () => {
    if (attempted) return;
    attempted = true;
    try {
      retire();
    } catch {
      // Preview cleanup cannot turn a started or settled main request into failure.
    }
  };
}

/** Provider entry can still be waiting on availability, credentials or native
 * admission. Retire the prepared review at the latest at actual main handoff. */
export function observePreparedMainHandoff(
  provider: LanguageModelProvider,
  onHandoff: () => void,
): LanguageModelProvider {
  const retire = onceAncillaryRetirement(onHandoff);
  const bind = (
    options: LanguageModelExecutionOptions | undefined,
  ): LanguageModelExecutionOptions => ({
    ...options,
    onTransportDispatch() {
      try {
        options?.onTransportDispatch?.();
      } finally {
        retire();
      }
    },
  });
  return {
    ...provider,
    generate: (request, options) => provider.generate(request, bind(options)),
    ...(provider.stream
      ? {
          stream: (request, options) =>
            provider.stream!(request, bind(options)),
        }
      : {}),
  };
}
