import type { NativeEventEmitter } from 'react-native';

/** Subscribe to object-shaped native voice bridge events and return an unsubscribe callback. */
export function createVoiceEventSubscriber(events: NativeEventEmitter) {
  return (name: string, listener: (event: Record<string, unknown>) => void) => {
    const sub = events.addListener(name, (event: unknown) => {
      if (event && typeof event === 'object')
        listener(event as Record<string, unknown>);
    });
    return () => sub.remove();
  };
}
