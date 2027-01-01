import { View } from 'react-native';
import { formatDateTime, t } from '../i18n';
import { AppText as Text } from '../layout/AppText';
import { appSpacing } from '../layout/appSpacing';
import { providerSettingsStyles } from '../layout/providerSettingsPresentation';
import type { ReportedCostRecord } from './providerReportedUsage';

/** A cap is not a credit balance and not a spend-to-cap percentage. The scope
 * and observation time belong to the actual provider reply. */
export function ProviderMonthlySpendLimit({
  receipt,
  checking = false,
  checkedBefore = false,
  supported = true,
}: {
  readonly receipt?: ReportedCostRecord['spendLimit'];
  readonly checking?: boolean;
  readonly checkedBefore?: boolean;
  readonly supported?: boolean;
}) {
  const value = receipt?.value;
  const state = !supported
    ? 'unavailable'
    : checking
      ? 'checking'
      : (value?.status ?? (checkedBefore ? 'failed' : 'not_checked'));
  const messages = {
    checking: 'provider.usage.spendLimitChecking',
    not_checked: 'provider.usage.spendLimitNotChecked',
    unavailable: 'provider.usage.spendLimitUnavailable',
    unknown: 'provider.usage.spendLimitUnknown',
    none: 'provider.usage.spendLimitNone',
    failed: 'provider.usage.spendLimitFailed',
    available: 'provider.usage.spendLimitFailed',
  } as const;
  const message =
    state === 'available' && value?.status === 'available'
      ? value.currency + ' ' + value.amount
      : t(messages[state]);
  return (
    <View style={{ gap: appSpacing.xs }} testID="provider-monthly-spend-limit">
      <Text>{t('provider.usage.monthlySpendLimit')}</Text>
      {supported ? (
        <Text style={providerSettingsStyles.detail}>
          {t('provider.usage.workspaceSpendScope')}
        </Text>
      ) : null}
      <Text testID="provider-monthly-spend-limit-value">{message}</Text>
      {receipt && !checking ? (
        <Text style={providerSettingsStyles.detail}>
          {t('provider.usage.reportedObserved', {
            time: formatDateTime(new Date(receipt.observedAt)),
          })}
        </Text>
      ) : null}
    </View>
  );
}

/** Providers without the same-credential official read keep both monetary
 * fields explicitly unavailable, distinct from their credit meter. */
export function ProviderSpendUnavailable() {
  return (
    <>
      <View style={{ gap: appSpacing.xs }} testID="provider-spend-unavailable">
        <Text>{t('provider.usage.reportedTitle')}</Text>
        <Text style={providerSettingsStyles.detail}>
          {t('provider.usage.reportedUnavailable')}
        </Text>
      </View>
      <ProviderMonthlySpendLimit supported={false} />
    </>
  );
}
