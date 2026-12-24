import { AppState } from 'react-native';
import type { ConversationVoiceProps } from './conversationVoiceDependencies';
import type { createRealtimeVoiceSession } from './realtimeVoiceSession';

export function ownsLiveAudio(
  live: ConversationVoiceProps,
  sessionOwner: ReturnType<typeof createRealtimeVoiceSession> | null,
) {
  const snapshot = live.store.getSnapshot();
  const session = snapshot.sessions.find(item => item.id === live.sessionId);
  const systemCallActive = sessionOwner?.isSystemCallActive() === true;
  // Only an already activated CallKit owner may use the selected route's
  // independent ownership witness instead of its foreground-only action gate.
  // A muted call keeps that owner; liveCommonConversationStartup blocks its tools.
  const entry =
    systemCallActive && AppState.currentState !== 'active'
      ? (live.isEntryCurrent?.routeOwnsDraft ?? live.isEntryCurrent)
      : live.isEntryCurrent;
  return Boolean(
    (systemCallActive ||
      AppState.currentState === 'active' ||
      (AppState.currentState === 'inactive' &&
        sessionOwner?.getState().phase === 'authorizing')) &&
    !live.busy &&
    !live.photoPending &&
    snapshot.activeId === live.sessionId &&
    session &&
    !session.busy &&
    !session.quarantined &&
    !session.restoring &&
    !session.restoreFailed &&
    !session.retryingSave &&
    !(session.restoreAfterRetry && session.unsavedCount) &&
    (entry?.() ?? true) &&
    live.store.photoDrafts.get(live.sessionId).status === 'empty',
  );
}
