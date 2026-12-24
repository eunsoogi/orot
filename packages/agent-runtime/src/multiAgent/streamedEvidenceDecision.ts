import {
  canStreamOrderedResult,
  providerSuccess,
  type LanguageModelProvider,
} from '@orot/model-runtime';
import type { ModelTextObserver } from './modelCall';
import type { RuntimeContext } from './runtimeContext';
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

/** Mark every reply of a report task, on any selected model. */
export function reportObserver<T>(
  { task, photoInput }: Pick<RuntimeContext<T>['options'], 'task' | 'photoInput'>,
  onTextEvent?: ModelTextObserver,
): ModelTextObserver | undefined {
  if (task?.nativeEvidenceProgress !== 'until_unchanged' || photoInput) return onTextEvent;
  return Object.assign((event: Parameters<ModelTextObserver>[0]) => onTextEvent?.(event), {
    ...onTextEvent,
    report: true as const,
  });
}

/** Choose how a guided request (schema or tools) may stream. An adapter that
 * declares `structuredOutputStreaming: false` keeps guided requests on its
 * complete path, except when it also declares an ordered stream and the reply is
 * a report, the answer after a lookup, or the Conversation early-stop decision.
 * That stream is private: the display observer sees nothing until the validated
 * result. Undefined means the request uses the complete path. */
export function guidedStreamObserver(
  provider: LanguageModelProvider,
  onTextEvent?: ModelTextObserver,
): { readonly observer?: ModelTextObserver } | undefined {
  const display = provider.capabilities.structuredOutputStreaming;
  if (display !== false && (display !== true || onTextEvent !== undefined))
    return { observer: onTextEvent };
  const streams =
    onTextEvent?.report || onTextEvent?.lookupAnswer || onTextEvent?.requiresEvidenceFromStream;
  if (!streams || !canStreamOrderedResult(provider)) return;
  return { observer: Object.assign(() => undefined, { ...onTextEvent }) };
}
