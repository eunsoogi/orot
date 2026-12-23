import { useSyncExternalStore } from 'react';
import { AppState } from 'react-native';
import { subscribeToAppStateChanges } from '../../appEntry/appForeground';
import type { ConversationSession } from '../../ragConversation/conversationSessionTypes';

// Exact live-owner key for retaining a staged frame until its canonical handoff.
export function possibilityHandoffKey(
  session:
    | Pick<ConversationSession, 'id' | 'modelSelectionAdmissionRevision'>
    | undefined,
  lease: { id: string; version: number } | null | undefined,
) {
  return JSON.stringify([
    session?.id,
    lease?.id,
    lease?.version,
    session?.modelSelectionAdmissionRevision,
  ]);
}

function subscribePossibilityPhase(change: () => void) {
  const subscription = subscribeToAppStateChanges(change);
  return () => subscription.remove();
}
const possibilityPhaseSnapshot = () => AppState.currentState;

/** Keep the active phase and the exact live owner together for startup adoption. */
export function usePossibilityHandoff(
  session: Parameters<typeof possibilityHandoffKey>[0],
  lease: Parameters<typeof possibilityHandoffKey>[1],
) {
  const phase = useSyncExternalStore(
    subscribePossibilityPhase,
    possibilityPhaseSnapshot,
  );
  return { phase, displayKey: possibilityHandoffKey(session, lease) };
}
