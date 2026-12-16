import { providerSuccess, type LanguageModelProvider } from '@orot/model-runtime';
import type { ModelTextObserver } from './modelCall';
import { requiredEvidenceDecision } from './verifiedModelReplay';

/** Only a task with an admitted follow-up may interrupt the initial guided
 * response. Close this iterator, never the run signal shared by native tools. */
export function observeEvidenceDecision(
  provider: LanguageModelProvider,
  requiresEvidence?: ModelTextObserver['requiresEvidenceFromStream'],
) {
  if (!requiresEvidence || !provider.stream) return;
  const decision = requiredEvidenceDecision();
  const observed: LanguageModelProvider = {
    ...provider,
    async *stream(request, options) {
      let raw = '';
      let inspecting = true;
      let interrupted = false;
      for await (const result of provider.stream!(request, options)) {
        if (inspecting && result.ok && !options?.signal?.aborted) {
          const event = result.value;
          if (event.type === 'tool_call') inspecting = false;
          if (event.type === 'text_delta' || event.type === 'text_snapshot') {
            // A replacement that rewrites a prefix is not an ordered stream.
            // Do not let a later valid snapshot override an unreadable start.
            if (event.type === 'text_snapshot' && !event.text.startsWith(raw)) inspecting = false;
            raw = (event.type === 'text_delta' ? raw + event.text : event.text).slice(0, 1024);
            try {
              if (inspecting && requiresEvidence(raw, request)) {
                interrupted = true;
                break;
              }
              if (raw.length === 1024) inspecting = false;
            } catch {
              // An unreadable prefix falls back to the ordinary terminal validator.
              inspecting = false;
            }
          }
        }
        yield result;
      }
      // The upstream return has settled. Give the buffered adapter a content-free
      // terminal event. Only this call's private identity can select the retry.
      if (interrupted && !options?.signal?.aborted)
        yield providerSuccess({ type: 'completed', response: decision.response } as const);
    },
  };
  return { provider: observed, decision };
}
