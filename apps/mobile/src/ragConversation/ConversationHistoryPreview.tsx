import { StyleSheet, View } from 'react-native';
import type { EvidenceReference } from '@orot/agent-runtime';
import { AppText as Text } from '../layout/AppText';
import { appColors } from '../layout/appColors';
import { ConversationMessage } from './ConversationMessage';
import { conversationHistoryActivity } from './conversationHistoryActivity';
import type { ConversationSession } from './conversationSessions';
import { t } from '../i18n';
import { appSpacing } from '../layout/appSpacing';
import { appFontSizes, appLineHeights } from '../layout/appTypography';
import { appRadii } from '../layout/appRadii';

const ignoreSource = (_reference: EvidenceReference) => undefined;
const ignoreLinkError = () => undefined;

/** Reads the selected in-memory thread without resolving source records or exposing another send action. */
export function ConversationHistoryPreview({
  session,
}: {
  readonly session: ConversationSession | null;
}) {
  const { visibleMessages } = conversationHistoryActivity(
    session?.messages ?? [],
    session?.pendingMessage ?? null,
    session?.id,
    session?.requestActivity,
    false,
    true,
  );

  return (
    <View style={styles.preview} testID="conversation-history-preview">
      <Text
        accessibilityRole="header"
        style={styles.title}
        testID="conversation-history-preview-title"
      >
        {session?.title ?? t('ragConversation.history.previewTitle')}
      </Text>
      <View
        style={styles.messages}
        testID="conversation-history-preview-messages"
      >
        {visibleMessages.length > 0 ? (
          visibleMessages.map(message => (
            <ConversationMessage
              key={message.id}
              message={message}
              onOpenSource={ignoreSource}
              onLinkError={ignoreLinkError}
              showCitations={false}
            />
          ))
        ) : (
          <Text
            style={styles.empty}
            testID="conversation-history-preview-empty"
          >
            {t('ragConversation.history.previewEmpty')}
          </Text>
        )}
        {session?.error ? (
          <Text
            accessibilityRole="alert"
            style={styles.error}
            testID="conversation-history-preview-error"
          >
            {session.error}
          </Text>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  preview: {
    flex: 1,
    minWidth: 0,
    minHeight: 0,
    gap: appSpacing.md,
    padding: appSpacing.xl,
    borderRadius: appRadii.xl,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: appColors.border,
    backgroundColor: appColors.surface,
  },
  title: {
    color: appColors.text,
    fontSize: appFontSizes.title2,
    fontWeight: '700',
  },
  messages: { gap: appSpacing.lg, paddingBottom: appSpacing.lg },
  empty: {
    color: appColors.secondary,
    fontSize: appFontSizes.callout,
    lineHeight: appLineHeights.callout,
  },
  error: { color: appColors.danger },
});
