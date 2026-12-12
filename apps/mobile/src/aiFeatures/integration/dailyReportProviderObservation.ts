import type { LanguageModelProvider } from '@orot/model-runtime';

/** Observe stock partial streams without changing their preview or terminal role. */
export function observeDailyReportProvider(provider: LanguageModelProvider) {
  let sawEvent = false;
  let completed = false;
  const observed: LanguageModelProvider = {
    ...provider,
    generate: (wire, options) => provider.generate(wire, options),
    ...(provider.stream
      ? {
          async *stream(req, options) {
            for await (const event of provider.stream!(req, options)) {
              if (
                event.ok &&
                (event.value.type === 'text_delta' ||
                  event.value.type === 'text_snapshot')
              )
                sawEvent = true;
              if (event.ok && event.value.type === 'completed')
                completed = true;
              yield event;
            }
          },
        }
      : {}),
  };
  return { observed, partial: () => sawEvent && !completed };
}
