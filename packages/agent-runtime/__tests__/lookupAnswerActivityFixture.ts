import { registerLookupAnswerActivity } from '../src';

/** A controllable app state for the lookup-answer limits. */
export function fakeActivity() {
  let active = true;
  const listeners = new Set<(active: boolean) => void>();
  const restore = registerLookupAnswerActivity({
    isActive: () => active,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  });
  return {
    set(next: boolean) {
      active = next;
      for (const listener of [...listeners]) listener(next);
    },
    listeners: () => listeners.size,
    restore,
  };
}
