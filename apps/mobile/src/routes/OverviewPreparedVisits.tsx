import { useEffect, useState } from 'react';
import { AppState, View } from 'react-native';
import { useIsFocused } from '@react-navigation/native';
import { useConversationSessions } from '../ragConversation/ConversationSessionsContext';
import { useConversationPresentationSnapshot } from '../ragConversation/useConversationPresentationSnapshot';
import { conversationExecutionNative } from '../ragConversation/conversationExecutionNative';
import { OverviewProtectedSnapshot } from './overview/OverviewProtectedSnapshot';
import { ManualVisitTargetPanels } from '../ragConversation/ManualVisitTargetPanels';
import type { AiFeatureServices } from '../aiFeatures/integration/featureServiceTypes';

/** Keep the same prepared card across ordinary phase changes, under its native protection surface. */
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
  const [locked, setLocked] = useState(false);
  const [surface, resetSurface] = useState(0);
  const store = useConversationSessions();
  const snapshot = useConversationPresentationSnapshot(store);
  useEffect(() => {
    const subscription = AppState.addEventListener('change', state =>
      setActive(state === 'active'),
    );
    const protection = conversationExecutionNative()?.subscribe(event => {
      if (event.kind !== 'protectedData') return;
      if (!event.available) setShown(false);
      setLocked(!event.available);
    });
    return () => {
      subscription.remove();
      protection?.();
    };
  }, []);
  const session = snapshot.sessions.find(item => item.id === snapshot.activeId);
  const interactive = focused && active;
  useEffect(() => {
    if (interactive && !locked && session) setShown(true);
  }, [interactive, locked, session, surface]);
  if (locked || !session || (!interactive && !shown)) return null;
  return (
    <OverviewProtectedSnapshot
      key={surface}
      onCovered={() => {
        setShown(false);
        resetSurface(value => value + 1);
      }}
    >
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
    </OverviewProtectedSnapshot>
  );
}
