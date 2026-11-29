import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { AppText } from '../../layout/AppText';
import { appColors } from '../../layout/appColors';
import { overviewProfileReply } from './overviewProfileReply';
import { FloatingAssistantSurface } from '../../assistantAppearance/FloatingAssistantSurface';
import { useFloatingIdentityInset } from '../../assistantAppearance/FloatingIdentityInset';
import { NavigationRouteScrollView } from '../../navigation/NavigationRouteScrollView';
import {
  FloatingComposerSurface,
  useFloatingComposerInset,
} from '../../ragConversation/FloatingComposerSurface';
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
  const reply = overviewProfileReply(
    session.messages,
    session.pendingMessage,
    mayShowReply,
  );
  return (
    <FloatingAssistantSurface
      session={session}
      profileVisualLift={profileVisualLift}
      reply={
        reply ? (
          <View style={styles.reply}>
            <AppText numberOfLines={2} testID="overview-assistant-reply">
              {reply.text}
            </AppText>
          </View>
        ) : undefined
      }
    >
      <FloatingComposerSurface composer={composer}>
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

const styles = StyleSheet.create({
  reply: {
    alignSelf: 'center',
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 16,
    backgroundColor: appColors.surface,
  },
});
