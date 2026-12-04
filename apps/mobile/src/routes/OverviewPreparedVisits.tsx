import { useCallback, useEffect, useState } from 'react';
import { AppState, View } from 'react-native';
import { useIsFocused } from '@react-navigation/native';
import { useConversationSessions } from '../ragConversation/ConversationSessionsContext';
import { useConversationPresentationSnapshot } from '../ragConversation/useConversationPresentationSnapshot';
import { useOverviewVisitFileAccess } from './overview/useOverviewVisitFileAccess';
import { ManualVisitTargetPanels } from '../ragConversation/ManualVisitTargetPanels';
import type { AiFeatureServices } from '../aiFeatures/integration/featureServiceTypes';

/** Keep the same prepared card across ordinary phase changes, while its session remains current. */
export function OverviewPreparedVisits({
  appointmentId,
  discover,
}: {
  readonly appointmentId?: string;
  readonly discover?: AiFeatureServices['conversationArtifacts'];
}) {
  const focused = useIsFocused();
  const [active, setActive] = useState(AppState.currentState === 'active');
  const [shown, setShown] = useState(false);
  const clearShown = useCallback(() => setShown(false), []);
  const fileAccess = useOverviewVisitFileAccess(clearShown);
  const store = useConversationSessions();
  const snapshot = useConversationPresentationSnapshot(store);
  useEffect(() => {
    const subscription = AppState.addEventListener('change', state =>
      setActive(state === 'active'),
    );
    return () => subscription.remove();
  }, []);
  const session = snapshot.sessions.find(item => item.id === snapshot.activeId);
  const interactive = focused && active;
  useEffect(() => {
    if (interactive && fileAccess === 'available' && session) setShown(true);
  }, [interactive, fileAccess, session]);
  if (fileAccess !== 'available' || !session || (!interactive && !shown))
    return null;
  return (
    <View pointerEvents={interactive ? 'auto' : 'none'}>
      <ManualVisitTargetPanels
        content="questions"
        embedded
        selectedAppointmentOnly
        appointmentId={appointmentId}
        store={store}
        sessionId={session.id}
        session={session}
        messages={session.messages}
        durableSessionId={store.toolSourceSessionId(session.id)}
        discover={discover}
        compact={false}
        disclaimer=""
      />
    </View>
  );
}
