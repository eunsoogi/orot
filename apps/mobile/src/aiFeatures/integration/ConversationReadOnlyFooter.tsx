import { Fragment } from 'react';
import { View } from 'react-native';
import { ConversationSavedOutputActions } from '../../ragConversation/ConversationHistoryHeader';
import { styles } from '../../ragConversation/ConversationScreen.styles';
import type { DisplayMessage } from '../../ragConversation/conversationDisplayMessage';
import type { ConversationSession } from '../../ragConversation/conversationSessionTypes';
import { ConversationSavedReportMessage } from './ConversationSavedReportMessage';
import type { AiFeatureFlowScreenProps } from './AiFeatureFlowScreenTypes';

/** Render saved entries under the transcript's existing owner, without granting a new reader. */
export function ConversationReadOnlyFooter({
  canPaint,
  messages,
  onOpenSavedAnalysis,
  onOpenSource,
  ownsConversationPresentation,
  ownsCurrentSession,
  services,
  taskCards,
}: Pick<
  AiFeatureFlowScreenProps,
  | 'onOpenSavedAnalysis'
  | 'onOpenSource'
  | 'ownsConversationPresentation'
  | 'services'
> & {
  readonly canPaint: boolean;
  readonly messages: readonly DisplayMessage[];
  readonly ownsCurrentSession: () => boolean;
  readonly taskCards: ConversationSession['taskCards'];
}) {
  return (
    <>
      {canPaint &&
        services.dailyReport &&
        taskCards?.map(({ task, id: cardId }) => {
          if (task.kind !== 'daily_report' || !task.report) return null;
          const { report } = task;
          if (
            messages.some(
              message =>
                message.dailyReport?.identity.key === report.identity.key &&
                message.dailyReport.runId === report.runId &&
                message.dailyReport.revision === report.revision,
            )
          )
            return null;
          return (
            <Fragment key={cardId}>
              <ConversationSavedReportMessage
                target={report}
                services={services}
                onOpenSource={onOpenSource}
              />
            </Fragment>
          );
        })}
      {canPaint && services.summaryHistory && onOpenSavedAnalysis ? (
        <View style={styles.header}>
          <ConversationSavedOutputActions
            onOpenSavedAnalysis={() => {
              if (
                ownsCurrentSession() &&
                ownsConversationPresentation?.() !== false
              )
                onOpenSavedAnalysis();
            }}
          />
        </View>
      ) : null}
    </>
  );
}
