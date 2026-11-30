import type { ReactNode } from 'react';
import { View, useWindowDimensions } from 'react-native';
import { OverviewFloatingProfileReply } from './OverviewFloatingProfileReply';
import { overviewProfileReply } from './overviewProfileReply';
import { FloatingAssistantSurface } from '../../assistantAppearance/FloatingAssistantSurface';
import { useFloatingIdentityInset } from '../../assistantAppearance/FloatingIdentityInset';
import { NavigationRouteScrollView } from '../../navigation/NavigationRouteScrollView';
import {
  FloatingComposerSurface,
  useFloatingComposerInset,
} from '../../ragConversation/FloatingComposerSurface';
import { OverviewComposerOmitsFooter } from '../../ragConversation/ConversationOverviewContent';
import type { ConversationSession } from '../../ragConversation/conversationSessionTypes';

/** The dashboard keeps one native scroll owner between the existing profile
 * and composer. Neither measurement can reset the active conversation. */
export function OverviewConversationSurface({
  session,
  composer,
  children,
  profileVisualLift,
  mayShowReply = false,
}: {
  readonly session: ConversationSession;
  readonly composer: ReactNode;
  readonly children: ReactNode;
  readonly profileVisualLift?: number;
  readonly mayShowReply?: boolean;
}) {
  const { fontScale } = useWindowDimensions();
  // At accessibility sizes the dock and dashboard need separate hit-tested bands.
  const docked = fontScale >= 2;
  const reply = overviewProfileReply(
    session.pendingMessage,
    mayShowReply && session.busy,
  );
  return (
    <FloatingAssistantSurface
      session={session}
      profileVisualLift={profileVisualLift}
      reply={reply ? <OverviewFloatingProfileReply text={reply} /> : null}
    >
      <FloatingComposerSurface
        docked={docked}
        composer={
          <OverviewComposerOmitsFooter.Provider value={true}>
            {composer}
          </OverviewComposerOmitsFooter.Provider>
        }
      >
        <OverviewConversationScroll>{children}</OverviewConversationScroll>
      </FloatingComposerSurface>
    </FloatingAssistantSurface>
  );
}

function OverviewConversationScroll({
  children,
}: {
  readonly children: ReactNode;
}) {
  const profile = useFloatingIdentityInset();
  const composer = useFloatingComposerInset();
  return (
    <NavigationRouteScrollView>
      <View accessible={false} style={{ height: profile }} />
      {children}
      <View accessible={false} style={{ height: composer }} />
    </NavigationRouteScrollView>
  );
}
