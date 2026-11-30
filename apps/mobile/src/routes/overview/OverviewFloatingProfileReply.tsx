import { ScrollView, StyleSheet, View } from 'react-native';
import { AppText } from '../../layout/AppText';
import { ConversationBubbleBody } from '../../ragConversation/ConversationMessageBubbles';
import { styles as conversationStyles } from '../../ragConversation/ConversationScreen.styles';

/** Preserve the historical assistant bubble without inserting a message row. */
export function OverviewFloatingProfileReply({
  text,
  error = false,
  bodyViewport,
  onContentHeight,
  scrollable = false,
}: {
  text: string;
  error?: boolean;
  bodyViewport?: number;
  onContentHeight?: (height: number) => void;
  scrollable?: boolean;
}) {
  const body = (
    <ConversationBubbleBody>
      <AppText
        accessibilityLabel={text}
        accessibilityRole={error ? 'alert' : undefined}
        style={[
          conversationStyles.messageText,
          error && conversationStyles.error,
        ]}
        testID={error ? 'rag-conversation-error' : 'overview-assistant-reply'}
      >
        {text}
      </AppText>
    </ConversationBubbleBody>
  );
  return (
    <View style={styles.reply} testID="overview-assistant-reply-bubble">
      <View
        accessible={false}
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        style={styles.tail}
        testID="overview-assistant-reply-tail"
      />
      {bodyViewport === undefined ? (
        body
      ) : (
        <ScrollView
          testID="overview-profile-reply-scroll"
          style={[styles.boundedScroll, { maxHeight: bodyViewport }]}
          scrollEnabled={scrollable}
          pointerEvents={scrollable ? 'auto' : 'none'}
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
export const overviewReplyChrome = replyMargin + replyTailHeight;

const styles = StyleSheet.create({
  // Leave breathing room after the measured profile, including wrapped names.
  reply: { maxWidth: '85%', alignItems: 'stretch', marginTop: replyMargin },
  boundedScroll: { flexGrow: 0 },
  // A symmetric upward triangle points to the centered profile in either locale.
  tail: {
    alignSelf: 'center',
    width: 0,
    height: 0,
    borderLeftWidth: 8,
    borderRightWidth: 8,
    borderBottomWidth: replyTailHeight,
    borderLeftColor: 'transparent',
    borderRightColor: 'transparent',
    borderBottomColor: conversationStyles.assistantBody.backgroundColor,
  },
});
