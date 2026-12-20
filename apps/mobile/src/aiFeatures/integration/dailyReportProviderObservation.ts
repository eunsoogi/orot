import type {
  LanguageModelProvider,
  LanguageModelRequest,
} from '@orot/model-runtime';
import { bindDailyReportTerminalSelection } from '../../providers/dailyReportTerminalSelection';

/** Observe the selected Daily final stream. Native lanes keep their exact request. */
export function observeDailyReportProvider(provider: LanguageModelProvider) {
  let sawEvent = false;
  let completed = false;
  const bind = (request: LanguageModelRequest) =>
    provider.capabilities.processing === 'on-device' ||
    provider.capabilities.nativeVisitToolGuidance === true
      ? request
      : bindDailyReportTerminalSelection(request);
  const observed: LanguageModelProvider = {
    ...provider,
    generate: (wire, options) => provider.generate(bind(wire), options),
    ...(provider.stream
      ? {
          async *stream(req, options) {
            for await (const event of provider.stream!(bind(req), options)) {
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
