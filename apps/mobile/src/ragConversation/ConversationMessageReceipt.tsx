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

/** Show local submission time separately from observed receipt times; no time-based success inference. */
export function ConversationMessageReceipt({
  delivery,
  now,
  testID = 'conversation-message-receipt',
  pending = false,
  inlinePending = false,
  localChoicePending = false,
}: {
  readonly delivery?: ConversationMessageDelivery;
  readonly now?: number;
  readonly testID?: string;
  readonly pending?: boolean;
  readonly inlinePending?: boolean;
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
  // In the narrow pending-photo row, preserve the time in the spoken receipt.
  const statusOnly = inlinePending && pending && !observed;
  return (
    <AppText
      testID={testID}
      style={[styles.receipt, statusOnly && styles.inlinePending]}
      accessibilityLiveRegion="polite"
      accessibilityLabel={`${t('conversationDelivery.submitted')} ${submission}${label ? ` · ${label}${observedDisplay ? ` ${observedDisplay}` : ''}` : ''}`}
      accessibilityHint={
        value.readAt ? t('conversationDelivery.readMeaning') : undefined
      }
    >
      {statusOnly
        ? label
        : submission +
          (label
            ? ` · ${label}${observedDisplay && observedDisplay !== submission ? ` ${observedDisplay}` : ''}`
            : '')}
    </AppText>
  );
}
/** The report's visible provenance is independent from the copyable prose. */
export function ConversationDailyReportIdentity({
  report,
}: {
  readonly report: NonNullable<DisplayMessage['dailyReport']>;
}) {
  return (
    <AppText>
      {t('dailyReport.followUpIdentity', {
        date: report.identity.localDate,
        zone: report.identity.timeZone,
      })}{' '}
      ·{' '}
      {t('dailyReport.savedRevision', {
        revision: report.revision,
      })}
    </AppText>
  );
}

const styles = StyleSheet.create({
  receipt: { alignSelf: 'flex-end', fontSize: 12, marginTop: 4 },
  inlinePending: { alignSelf: 'center', flexShrink: 1, marginTop: 0 },
});
