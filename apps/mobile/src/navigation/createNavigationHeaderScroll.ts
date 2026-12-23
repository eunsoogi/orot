import type { NativeScrollEvent, NativeSyntheticEvent } from 'react-native';

type ScrollEvent = NativeSyntheticEvent<NativeScrollEvent>;

/** A stock screen-owned native scroll supplies its existing heading offset without rerendering its body. */
export function createNavigationHeaderScroll() {
  let offset = 0;
  const listeners = new Set<() => void>();
  return {
    readOffset: () => offset,
    observeViewportScroll(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    onScroll({ nativeEvent }: ScrollEvent) {
      const next = Math.max(0, nativeEvent.contentOffset.y);
      if (!Number.isFinite(next) || next === offset) return;
      offset = next;
      listeners.forEach(listener => listener());
    },
  };
}
