import { createContext, useContext, type ReactNode } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { t } from '../i18n';
import { conversationDeletionCopy as copy } from '../i18n/conversationDeletionKo';
import { AppText } from '../layout/AppText';
import { appColors } from '../layout/appColors';
import { appSpacing } from '../layout/appSpacing';
import { appFontSizes, appLineHeights } from '../layout/appTypography';
import type { ConversationTaskCard } from '../storage/conversationTaskCardCodec';
import { useOptionalConversationSessions } from './ConversationSessionsContext';
import { useConversationDeletionHandlers } from './ConversationDeletionContext';
import { ConversationVoiceEndMarker } from './ConversationVoiceEndMarker';
import type { TimelineMark } from './joinedHistoryDisplay';

export type DailyReportTask = Extract<
  ConversationTaskCard,
  { readonly kind: 'daily_report' }
>;
/** Draws a stored report card for reading only: it saves nothing into the card
 * and offers no request. The route supplies it with its report reader. */
export const ReadOnlyReportCardContext = createContext<
  ((task: DailyReportTask, id: string) => ReactNode) | undefined
>(undefined);

/** One place of the joined history that holds no message. */
export function ConversationTimelineMark({
  mark,
  sessionId,
}: {
  readonly mark: TimelineMark;
  readonly sessionId?: string;
}) {
  const handlers = useConversationDeletionHandlers();
  if (mark.kind === 'session-start') {
    const rule = (
      <View
        testID="conversation-session-start"
        style={styles.rule}
        accessible={false}
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        pointerEvents="none"
      />
    );
    const deleteSession =
      sessionId && handlers?.onRequestDeleteSession ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={copy.sessionAction}
          testID={`conversation-session-start-delete-${sessionId}`}
          hitSlop={8}
          onPress={() => handlers.onRequestDeleteSession?.(sessionId)}
          style={styles.sessionAction}
        >
          <AppText style={styles.sessionActionText}>
            {copy.sessionAction}
          </AppText>
        </Pressable>
      ) : null;
    if (!mark.words && !deleteSession) return rule;
    return (
      <View style={styles.start}>
        {rule}
        {mark.words ? (
          <AppText style={styles.note}>
            {t('ragConversation.history.sessionStart')}
          </AppText>
        ) : null}
        {deleteSession}
      </View>
    );
  }
  // A stored row that cannot be read is not an error of the screen.
  if (mark.kind === 'unreadable')
    return (
      <AppText testID="conversation-unreadable-rows" style={styles.note}>
        {t('ragConversation.history.unreadable')}
      </AppText>
    );
  return <EarlierConversationCard mark={mark} />;
}

function EarlierConversationCard({
  mark: { card, conversation },
}: {
  mark: Extract<TimelineMark, { readonly kind: 'card' }>;
}) {
  const store = useOptionalConversationSessions();
  const renderReport = useContext(ReadOnlyReportCardContext);
  if (card.task.kind === 'daily_report')
    return <>{renderReport?.(card.task, card.id)}</>;
  if (card.task.kind !== 'voice_end') return null;
  const readQuote = store?.readEarlierVoiceQuote;
  return (
    <ConversationVoiceEndMarker
      changesOf={card.id}
      task={card.task}
      deleteTarget={{
        id: card.id,
        sessionId: conversation.id,
        createdAt: card.createdAt,
      }}
      readObserved={
        card.hasObservedVoiceCaptions && readQuote
          ? signal => readQuote({ conversation, marker: card.id, signal })
          : undefined
      }
    />
  );
}

const styles = StyleSheet.create({
  rule: { height: 1, backgroundColor: appColors.border },
  start: { gap: appSpacing.sm },
  note: {
    color: appColors.secondary,
    fontSize: appFontSizes.subhead,
    lineHeight: appLineHeights.subhead,
    textAlign: 'center',
  },
  sessionAction: {
    alignSelf: 'center',
    minHeight: 44,
    minWidth: 44,
    justifyContent: 'center',
    paddingVertical: appSpacing.xs,
  },
  sessionActionText: {
    color: appColors.danger,
    fontSize: appFontSizes.caption,
    fontWeight: '600',
  },
});
