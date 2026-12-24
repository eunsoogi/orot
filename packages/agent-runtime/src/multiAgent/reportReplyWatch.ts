import type { ModelTextObserver } from './modelCall';
import type { RuntimeContext } from './runtimeContext';

/** Every report reply ends when it stops moving forward, on any selected model. The
 * route qualifies by its declared limits, not by name or location. There is no length
 * limit: a reply that still says something new can take as long as it needs. */
export function watchedReport<T>(
  { provider, task, photoInput }: RuntimeContext<T>['options'],
  onTextEvent?: ModelTextObserver,
): ModelTextObserver | undefined {
  if (
    task?.nativeEvidenceProgress !== 'until_unchanged' ||
    photoInput ||
    onTextEvent?.watchLookupAnswer ||
    !provider.capabilities.lookupAnswerWatchdog ||
    !provider.capabilities.streaming ||
    !provider.stream
  )
    return onTextEvent;
  return Object.assign((event: Parameters<ModelTextObserver>[0]) => onTextEvent?.(event), {
    ...onTextEvent,
    watchReport: true as const,
  });
}
