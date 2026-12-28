import { Pressable, StyleSheet, View } from 'react-native';
import { AppText } from '../layout/AppText';
import { conversationMessageTimestamp } from './conversationMessageTimestamp';
import { appColors } from '../layout/appColors';
import { appFontSizes } from '../layout/appTypography';
import { appSpacing } from '../layout/appSpacing';
import { conversationDeletionCopy as copy } from '../i18n/conversationDeletionKo';
import { useConversationDeletionHandlers } from './ConversationDeletionContext';
import type { SingleAnswerDeletionTarget } from '../storage/singleAnswerDeletion';

/** Legacy replies have no original answer instant, so never substitute restoration time. */
export function ConversationAnswerTimestamp({
  timestamp,
  now,
  testID = 'conversation-answer-timestamp',
  deleteTarget,
}: {
  readonly timestamp?: string;
  readonly now?: number;
  readonly testID?: string;
  readonly deleteTarget?: SingleAnswerDeletionTarget;
}) {
  const handlers = useConversationDeletionHandlers();
  const label = timestamp && conversationMessageTimestamp(timestamp, now);
  const canDeleteAnswer = Boolean(deleteTarget && handlers?.onDeleteAnswer);
  const canDeleteSession = Boolean(
    deleteTarget && handlers?.onRequestDeleteSession,
  );
  if (!label && !canDeleteAnswer && !canDeleteSession) return null;
  return (
    <View style={styles.row}>
      {label ? (
        <AppText
          testID={testID}
          style={styles.timestamp}
          accessibilityLabel={label}
        >
          {label}
        </AppText>
      ) : null}
      {canDeleteAnswer && deleteTarget ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={copy.answerAction}
          testID={`conversation-answer-delete-${deleteTarget.id}`}
          hitSlop={8}
          onPress={() => handlers?.onDeleteAnswer?.(deleteTarget)}
          style={styles.action}
        >
          <AppText style={styles.actionText}>{copy.answerAction}</AppText>
        </Pressable>
      ) : null}
      {canDeleteSession && deleteTarget ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={copy.sessionAction}
          testID={`conversation-turn-session-delete-${deleteTarget.id}`}
          hitSlop={8}
          onPress={() =>
            handlers?.onRequestDeleteSession?.(deleteTarget.sessionId)
          }
          style={styles.action}
        >
          <AppText style={styles.actionText}>{copy.sessionAction}</AppText>
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: appSpacing.sm,
    marginTop: appSpacing.xs,
  },
  timestamp: {
    alignSelf: 'flex-start',
    fontSize: appFontSizes.caption,
  },
  action: {
    minHeight: 44,
    minWidth: 44,
    justifyContent: 'center',
    paddingVertical: appSpacing.xs,
  },
  actionText: {
    color: appColors.danger,
    fontSize: appFontSizes.caption,
    fontWeight: '600',
  },
});
