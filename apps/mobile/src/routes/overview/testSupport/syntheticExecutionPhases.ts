import { AppState } from 'react-native';
import type { ConversationExecutionEvent } from '../../../ragConversation/conversationExecutionLease';
import { conversationExecutionNative } from '../../../ragConversation/conversationExecutionNative';

/** Installs the native execution bridge double. The returned function sends one
 * phase or protected-data event to every subscriber. */
export function installExecutionPhases() {
  let unlocked = true;
  const observers = new Set<(event: ConversationExecutionEvent) => void>();
  jest.mocked(conversationExecutionNative).mockReturnValue({
    bridgeAvailable: true,
    currentPhase: () =>
      AppState.currentState === 'active' ? 'active' : 'background',
    protectedDataAvailable: async () => unlocked,
    begin: async () => true,
    isActive: async () => true,
    end: () => {},
    subscribe: observer => {
      observers.add(observer);
      return () => observers.delete(observer);
    },
  });
  return (event: ConversationExecutionEvent) => {
    if (event.kind === 'protectedData') unlocked = event.available;
    for (const observer of [...observers]) observer(event);
  };
}
