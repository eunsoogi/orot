import { StyleSheet, View } from 'react-native';
import { AppText } from '../../layout/AppText';
import { ConversationBubbleBody } from '../../ragConversation/ConversationMessageBubbles';
import { styles as conversationStyles } from '../../ragConversation/ConversationScreen.styles';

/** Preserve the historical assistant bubble without inserting a message row. */
export function OverviewFloatingProfileReply({ text }: { text: string }) {
  return (
    <View style={styles.reply}>
      <View
        accessible={false}
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        style={styles.tail}
        testID="overview-assistant-reply-tail"
      />
      <ConversationBubbleBody>
        <AppText
          accessibilityLabel={text}
          numberOfLines={2}
          style={conversationStyles.messageText}
          testID="overview-assistant-reply"
        >
          {text}
        </AppText>
      </ConversationBubbleBody>
    </View>
  );
}

const styles = StyleSheet.create({
  reply: { maxWidth: '85%', alignItems: 'stretch' },
  // A symmetric upward triangle points to the centered profile in either locale.
  tail: {
    alignSelf: 'center',
    width: 0,
    height: 0,
    borderLeftWidth: 8,
    borderRightWidth: 8,
    borderBottomWidth: 8,
    borderLeftColor: 'transparent',
    borderRightColor: 'transparent',
    borderBottomColor: conversationStyles.assistantBody.backgroundColor,
  },
});
