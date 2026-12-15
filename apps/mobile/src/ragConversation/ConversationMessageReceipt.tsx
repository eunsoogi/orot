import { StyleSheet } from 'react-native';
import { AppText } from '../layout/AppText';
import { t } from '../i18n';
import {
  conversationMessageTimestamp,
  conversationMessageTimestampNow,
} from './conversationMessageTimestamp';
import type { DisplayMessage } from './conversationDisplayMessage';
import {
  parseConversationMessageDelivery,
  type ConversationMessageDelivery,
} from './conversationMessageDelivery';
import { appFontSizes } from '../layout/appTypography';
import { appSpacing } from '../layout/appSpacing';

/** Show local submission time separately from observed receipt times; no time-based success inference. */
export function ConversationMessageReceipt({
  delivery,
  now,
  testID = 'conversation-message-receipt',
  pending = false,
  localChoicePending = false,
}: {
  readonly delivery?: ConversationMessageDelivery;
  readonly now?: number;
  readonly testID?: string;
  readonly pending?: boolean;
  readonly localChoicePending?: boolean;
}) {
  const value = parseConversationMessageDelivery(delivery);
  if (!value) {
    // The choice is locally queued, but a submission time or remote receipt does not yet exist.
    return localChoicePending && delivery === undefined && !pending ? (
      <AppText
        testID={testID}
        style={styles.receipt}
        accessibilityLiveRegion="polite"
      >
        {t('conversationDelivery.sending')}
      </AppText>
    ) : null;
  }
  const label = value.readAt
    ? t('conversationDelivery.read')
    : value.acceptedAt
      ? t('conversationDelivery.sent')
      : pending
        ? t('conversationDelivery.sending')
        : '';
  const observed = value.readAt ?? value.acceptedAt;
  const submission = conversationMessageTimestamp(value.submittedAt, now);
  // Keep the observation only when it uses the same date or time mode.
  const clock = conversationMessageTimestampNow(
    value.submittedAt,
    now ?? Date.now(),
  );
  const day = 24 * 60 * 60 * 1000;
  const sameMode =
    observed &&
    clock - Date.parse(observed) < day ===
      clock - Date.parse(value.submittedAt) < day;
  const observedDisplay =
    sameMode && observed
      ? conversationMessageTimestamp(observed, clock)
      : undefined;
  return (
    <AppText
      testID={testID}
      style={styles.receipt}
      accessibilityLiveRegion="polite"
      accessibilityLabel={`${t('conversationDelivery.submitted')} ${submission}${label ? ` ${label}${observedDisplay ? ` ${observedDisplay}` : ''}` : ''}`}
      accessibilityHint={
        value.readAt ? t('conversationDelivery.readMeaning') : undefined
      }
    >
      {submission +
        (label
          ? ` ${label}${observedDisplay && observedDisplay !== submission ? ` ${observedDisplay}` : ''}`
          : '')}
    </AppText>
  );
}
/** Keep a dedicated analysis identity separate from the copyable prose. */
export function ConversationAnalysisIdentity({
  message,
}: {
  readonly message: DisplayMessage;
}) {
  if (message.localClarification)
    return (
      <AppText
        accessibilityRole="header"
        testID="conversation-visit-clarification"
      >
        {t('overview.artifact.visitTitle')}
      </AppText>
    );

  const report = message.dailyReport;
  if (!report) return null;
  return (
    <AppText>
      {t('dailyReport.followUpIdentity', {
        date: report.identity.localDate,
        zone: report.identity.timeZone,
      })}{' '}
      {t('dailyReport.savedRevision', {
        revision: report.revision,
      })}
    </AppText>
  );
}

const styles = StyleSheet.create({
  receipt: {
    alignSelf: 'flex-end',
    fontSize: appFontSizes.caption,
    marginTop: appSpacing.xs,
  },
});
