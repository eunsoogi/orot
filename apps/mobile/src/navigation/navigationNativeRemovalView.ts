import { createContext } from 'react';

export function createNativeRemovalView() {
  const callbacks = new Map<string, Set<() => void>>();
  return {
    listen(routeKey: string, onCommit: () => void) {
      const listeners = callbacks.get(routeKey) ?? new Set<() => void>();
      listeners.add(onCommit);
      callbacks.set(routeKey, listeners);
      return () => {
        listeners.delete(onCommit);
        if (!listeners.size && callbacks.get(routeKey) === listeners)
          callbacks.delete(routeKey);
      };
    },
    complete(routeKey: string) {
      const listeners = callbacks.get(routeKey);
      callbacks.delete(routeKey);
      listeners?.forEach(listener => listener());
    },
    clear() {
      callbacks.clear();
    },
  };
}

export const NativeRemovalViewContext = createContext<ReturnType<
  typeof createNativeRemovalView
> | null>(null);
