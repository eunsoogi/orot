import { dateDisplayFormatter } from '../i18n/dateDisplay';
import { View, StyleSheet } from 'react-native';
import { ConversationBubbleEntrance } from './ConversationBubbleEntrance';
import { conversationBubbleKey } from './conversationBubbleEntrances';
import { AppText } from '../layout/AppText';
import { t } from '../i18n';
import { styles } from './ConversationScreen.styles';
import {
  markSteeringLatency,
  steeringLatencyTracked,
} from './steeringLatencyDiagnostic';
import type { StoredSteeringInstruction } from '../storage/conversationSteeringStorage';
import { appSpacing } from '../layout/appSpacing';
import { appFontSizes } from '../layout/appTypography';

/** Local enqueue/write is not a receipt. Read means provider application, not claimed comprehension. */
export function ConversationSteeringMessages({
  instructions = [],
  restored,
}: {
  readonly instructions?: readonly StoredSteeringInstruction[];
  readonly restored?: boolean;
}) {
  return (
    <>
      {instructions.map(row => {
        const receipt =
          row.status === 'applied'
            ? t('conversationSteering.read')
            : row.status === 'not_applied'
              ? t('conversationSteering.not_applied')
              : row.serverAccepted
                ? t('conversationSteering.sent')
                : null;
        const observedAt =
          row.status === 'applied'
            ? row.readAt
            : row.status !== 'not_applied' && row.serverAccepted
              ? row.sentAt
              : undefined;
        const formatTime = (value?: string) =>
          value && Number.isFinite(Date.parse(value))
            ? dateDisplayFormatter('ko-KR', {
                hour: 'numeric',
                minute: '2-digit',
              }).format(new Date(value))
            : undefined;
        const submittedTime = formatTime(row.submittedAt);
        const receiptTime = formatTime(observedAt);
        const receiptText = [
          submittedTime,
          receipt
            ? `${receipt}${receiptTime ? ` ${receiptTime}` : ''}`
            : undefined,
        ]
          .filter(Boolean)
          .join(' · ');
        const tracked = !restored && steeringLatencyTracked(row.id);
        return (
          <View
            key={row.id}
            onLayout={
              tracked
                ? ({ nativeEvent: { layout } }) => {
                    if (layout.width > 0 && layout.height > 0)
                      markSteeringLatency(row.id, 'steering_row_layout');
                  }
                : undefined
            }
            style={receiptStyles.row}
            testID="conversation-steering-message"
          >
            <ConversationBubbleEntrance
              entranceKey={conversationBubbleKey('steering', row.id)}
              restored={restored}
              style={styles.userMessage}
            >
              {/* Use the ordinary outgoing inset on the content, not the
                  painted animation host. The receipt remains outside it. */}
              <View style={styles.userMessageBody}>
                <AppText
                  selectable
                  style={[styles.messageText, styles.userText]}
                >
                  {row.text}
                </AppText>
              </View>
            </ConversationBubbleEntrance>
            {receiptText ? (
              <AppText
                onTextLayout={
                  tracked && row.status === 'applied' && row.readAt
                    ? ({ nativeEvent: { lines } }) => {
                        // A queued native event from the timestamp/Sent state is not a Read layout.
                        const normalize = (value: string) =>
                          value.replace(/\s/gu, '');
                        if (
                          Array.isArray(lines) &&
                          lines.every(line => typeof line?.text === 'string') &&
                          normalize(lines.map(line => line.text).join('')) ===
                            normalize(receiptText)
                        )
                          markSteeringLatency(row.id, 'steering_read_layout');
                      }
                    : undefined
                }
                accessibilityLiveRegion="polite"
                accessibilityHint={
                  row.status === 'applied'
                    ? t('conversationSteering.readHint')
                    : undefined
                }
                style={receiptStyles.receipt}
              >
                {receiptText}
              </AppText>
            ) : null}
          </View>
        );
      })}
    </>
  );
}
const receiptStyles = StyleSheet.create({
  row: { alignSelf: 'stretch', gap: appSpacing.xs },
  receipt: { alignSelf: 'flex-end', fontSize: appFontSizes.caption },
});
