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
  // Inactive is not left: a muted call stays until the background. Its tools
  // stay blocked by liveCommonConversationStartup, which needs live audio.
  const mutedInactive =
    AppState.currentState === 'inactive' && sessionOwner?.isMuted() === true;
  // Only an already activated CallKit owner or a muted inactive call may use the
  // selected route's independent ownership witness instead of its
  // foreground-only action gate.
  const entry =
    mutedInactive || (systemCallActive && AppState.currentState !== 'active')
      ? (live.isEntryCurrent?.routeOwnsDraft ?? live.isEntryCurrent)
      : live.isEntryCurrent;
  return Boolean(
    (systemCallActive ||
      mutedInactive ||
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
