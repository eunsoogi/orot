import type { ReactNode } from 'react';
import { StyleSheet, View, useWindowDimensions } from 'react-native';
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
import { OverviewComposerDisclosureInScroll } from '../../ragConversation/ConversationOverviewContent';
import { getRagConversationCopy } from '../../ragConversation/copy';
import { styles as conversationStyles } from '../../ragConversation/ConversationScreen.styles';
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
  // Keep the full caution in the reading flow instead of laying transparent text over cards.
  const docked = fontScale >= 2;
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
      <FloatingComposerSurface
        docked={docked}
        composer={
          <OverviewComposerDisclosureInScroll.Provider value={docked}>
            {composer}
          </OverviewComposerDisclosureInScroll.Provider>
        }
      >
        <OverviewConversationScroll>
          {children}
          {docked && (
            <AppText
              style={[conversationStyles.disclaimer, styles.readingDisclosure]}
              testID="overview-composer-reading-disclosure"
            >
              {getRagConversationCopy().disclaimer}
            </AppText>
          )}
        </OverviewConversationScroll>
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
  readingDisclosure: { paddingHorizontal: 20, paddingVertical: 12 },
  reply: {
    alignSelf: 'center',
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 16,
    backgroundColor: appColors.surface,
  },
});
