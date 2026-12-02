import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import { AppText } from '../../layout/AppText';
import { t } from '../../i18n';
import { appColors } from '../../layout/appColors';
import { styles as conversationStyles } from '../../ragConversation/ConversationScreen.styles';

/** Preserve the historical assistant bubble without inserting a message row. */
export function OverviewFloatingProfileReply({
  text,
  error = false,
  bodyViewport,
  onContentHeight,
  scrollable = false,
  onDismiss,
}: {
  text: string;
  error?: boolean;
  bodyViewport?: number;
  onContentHeight?: (height: number) => void;
  scrollable?: boolean;
  onDismiss?: () => void;
}) {
  const Body = onDismiss ? Pressable : View;
  const body = (
    <Body
      testID="conversation-message-body"
      style={styles.body}
      {...(onDismiss
        ? {
            onPress: onDismiss,
            accessibilityRole: 'button' as const,
            accessibilityLabel: text,
            accessibilityHint: t('ragConversation.dismissFloatingReply'),
          }
        : {})}
    >
      <AppText
        accessible={onDismiss ? false : undefined}
        accessibilityLabel={onDismiss ? undefined : text}
        accessibilityRole={error ? 'alert' : undefined}
        style={[
          conversationStyles.messageText,
          error && conversationStyles.error,
        ]}
        testID={error ? 'rag-conversation-error' : 'overview-assistant-reply'}
      >
        {text}
      </AppText>
    </Body>
  );
  return (
    <View style={styles.reply} testID="overview-assistant-reply-bubble">
      <View
        accessible={false}
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        style={styles.tail}
        testID="overview-assistant-reply-tail"
      >
        <Svg width={replyTailWidth} height={replyTailHeight + 1}>
          {/* The extra painted point joins the body rim without changing measured clearance. */}
          <Path d="M 1,9 L 8,1 L 15,9 Z" fill={appColors.primarySoft} />
          <Path
            d="M 1,9 L 8,1 L 15,9"
            fill="none"
            stroke={appColors.primaryText}
            strokeWidth={1}
            strokeLinejoin="round"
          />
        </Svg>
      </View>
      {bodyViewport === undefined ? (
        body
      ) : (
        <ScrollView
          testID="overview-profile-reply-scroll"
          style={[styles.boundedScroll, { maxHeight: bodyViewport }]}
          scrollEnabled={scrollable}
          pointerEvents={scrollable || onDismiss ? 'auto' : 'none'}
          accessibilityElementsHidden={false}
          keyboardShouldPersistTaps="handled"
          onContentSizeChange={(_width, height) => onContentHeight?.(height)}
        >
          {body}
        </ScrollView>
      )}
    </View>
  );
}

const replyMargin = 4;
const replyTailHeight = 8;
const replyTailWidth = 16;
export const overviewReplyChrome = replyMargin + replyTailHeight;

const styles = StyleSheet.create({
  // Leave breathing room after the measured profile, including wrapped names.
  reply: {
    maxWidth: '85%',
    alignItems: 'stretch',
    marginTop: replyMargin,
    shadowColor: '#000000',
    shadowOpacity: 0.25,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 4 },
  },
  body: {
    ...conversationStyles.assistantBody,
    ...conversationStyles.assistantBodyContent,
    backgroundColor: appColors.primarySoft,
    borderColor: appColors.primaryText,
    borderWidth: 1,
  },
  boundedScroll: { flexGrow: 0 },
  // The complete symmetric path has real layout bounds; its tip is the top
  // of this box rather than paint from a zero-height border.
  tail: {
    alignSelf: 'center',
    width: replyTailWidth,
    height: replyTailHeight,
    zIndex: 1,
  },
});
