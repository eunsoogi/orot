import { ScrollView, StyleSheet, View } from 'react-native';
import Svg, { Polygon } from 'react-native-svg';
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
      >
        <Svg width={replyTailWidth} height={replyTailHeight}>
          <Polygon
            points="0,8 8,0 16,8"
            fill={conversationStyles.assistantBody.backgroundColor}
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
const replyTailWidth = 16;
export const overviewReplyChrome = replyMargin + replyTailHeight;

const styles = StyleSheet.create({
  // Leave breathing room after the measured profile, including wrapped names.
  reply: { maxWidth: '85%', alignItems: 'stretch', marginTop: replyMargin },
  boundedScroll: { flexGrow: 0 },
  // The complete symmetric path has real layout bounds; its tip is the top
  // of this box rather than paint from a zero-height border.
  tail: {
    alignSelf: 'center',
    width: replyTailWidth,
    height: replyTailHeight,
  },
});
