import { useSyncExternalStore } from 'react';
import { Text } from 'react-native';
import { conversationComposerDisabled } from '../src/ragConversation/conversationComposerDisabled';
import { useConversationSessions } from '../src/ragConversation/ConversationSessionsContext';

/** Observe the stock durable owner before XCTest focuses its keyed native editor. */
export function ContinuousRetentionProbeStatus({ status }: { status: string }) {
  const store = useConversationSessions();
  const snapshot = useSyncExternalStore(store.subscribe, store.getSnapshot);
  const active = snapshot.sessions.find(item => item.id === snapshot.activeId);
  const failed = active?.modelSelectionFailed || active?.restoreFailed;
  const ready =
    active &&
    store.toolSourceSessionId(active.id) &&
    !conversationComposerDisabled(active);
  const composer = failed ? 'unavailable' : ready ? 'ready' : 'waiting';
  return (
    <Text testID="retention-probe-status">{`${status} composer:${composer} owner:${active?.id ?? 'none'}`}</Text>
  );
}
