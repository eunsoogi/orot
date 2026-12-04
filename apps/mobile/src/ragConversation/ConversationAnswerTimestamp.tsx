import { StyleSheet } from 'react-native';
import { AppText } from '../layout/AppText';
import { conversationMessageTimestamp } from './conversationMessageTimestamp';

/** Legacy replies have no original answer instant, so never substitute restoration time. */
export function ConversationAnswerTimestamp({
  timestamp,
  now,
  testID = 'conversation-answer-timestamp',
}: {
  readonly timestamp?: string;
  readonly now?: number;
  readonly testID?: string;
}) {
  const label = timestamp && conversationMessageTimestamp(timestamp, now);
  if (!label) return null;
  return (
    <AppText
      testID={testID}
      style={styles.timestamp}
      accessibilityLabel={label}
    >
      {label}
    </AppText>
  );
}
const styles = StyleSheet.create({
  timestamp: { alignSelf: 'flex-start', fontSize: 12, marginTop: 4 },
});
