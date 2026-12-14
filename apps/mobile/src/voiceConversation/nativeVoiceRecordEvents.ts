import type { NativeEventEmitter } from 'react-native';

// Keep the existing native event value and remove exactly this subscription.
// Event-specific parsing and authorization stay with each voice adapter.
export function createVoiceRecordSubscriber(
  events: Pick<NativeEventEmitter, 'addListener'>,
) {
  return (name: string, listener: (event: Record<string, unknown>) => void) => {
    const sub = events.addListener(name, (event: unknown) => {
      if (event && typeof event === 'object')
        listener(event as Record<string, unknown>);
    });
    return () => sub.remove();
  };
}
