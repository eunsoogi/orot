import { useEffect, useRef } from 'react';
import { AccessibilityInfo, StyleSheet, View } from 'react-native';
import { formatDateTime, t } from '../i18n';
import { AppButton as Button } from '../layout/AppButton';
import { AppText as Text } from '../layout/AppText';
import { appColors } from '../layout/appColors';
import { appSpacing } from '../layout/appSpacing';
import { providerSettingsStyles } from '../layout/providerSettingsPresentation';
import type {
  ReportedCostView,
  ReportingPeriod,
} from './providerReportedUsage';

const periodTimes = (period: ReportingPeriod) => ({
  start: formatDateTime(new Date(period.startingAt)),
  end: formatDateTime(new Date(period.endingAt)),
});

/** The reported cost itself is the text of the reported state. */
function stateText(view: ReportedCostView) {
  switch (view.state) {
    case 'not_checked':
      return t('provider.usage.reportedCostNotChecked');
    case 'awaiting_period':
      return view.availableAt === undefined
        ? undefined
        : t('provider.usage.reportedCostAwaitingPeriod', {
            time: formatDateTime(new Date(view.availableAt)),
          });
    case 'checking':
      return t('provider.usage.reportedCostChecking');
    case 'refused':
      return t('provider.usage.reportedCostRefused');
    case 'no_data':
      // The period stays in this sentence because an earlier cost beside it can cover
      // a different one. No data is not a zero cost.
      return view.answer
        ? t(
            'provider.usage.reportedCostNoData',
            periodTimes(view.answer.period),
          )
        : undefined;
    case 'failed':
      return t('provider.usage.reportedCostFailed');
    case 'reported':
      return undefined;
  }
}

/** Shared cost states and wording for every provider that reports cost. Providers
 * supply only what the cost covers and the check itself. */
export function ProviderReportedCostSection({
  scope,
  view,
  onCheck,
  disabled = false,
}: {
  readonly scope: string;
  readonly view: ReportedCostView;
  readonly onCheck: () => void;
  readonly disabled?: boolean;
}) {
  const { cost, answer } = view;
  const state = stateText(view);
  const waitingText = view.state === 'awaiting_period' ? state : undefined;
  const announced = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (announced.current === waitingText) return;
    announced.current = waitingText;
    // This action does not enter busy state. VoiceOver needs the new text once.
    if (waitingText) AccessibilityInfo.announceForAccessibility(waitingText);
  }, [waitingText]);
  const checking = view.state === 'checking';
  const failed = view.state === 'failed';
  // A settled answer without a cost would otherwise contradict the cost above it.
  const costIsEarlier =
    !!cost && (failed || view.state === 'refused' || view.state === 'no_data');
  return (
    <View style={styles.group} testID="provider-reported-usage">
      <Text>{t('provider.usage.reportedTitle')}</Text>
      <Text style={providerSettingsStyles.detail}>{scope}</Text>
      {cost ? (
        <>
          <Text style={providerSettingsStyles.detail}>
            {t('provider.usage.reportedPeriod', periodTimes(cost.period))}
          </Text>
          <Text style={providerSettingsStyles.detail}>
            {t('provider.usage.reportedObserved', {
              time: formatDateTime(new Date(cost.observedAt)),
            })}
          </Text>
          <Text testID="provider-reported-usage-cost">
            {t('provider.usage.reportedCost', {
              value: cost.currency + ' ' + cost.amount,
            })}
          </Text>
          <Text style={providerSettingsStyles.detail}>
            {t('provider.usage.reportedFreshness', {
              time: formatDateTime(new Date(cost.dataRefreshedAt)),
            })}
          </Text>
          {cost.partial ? (
            <Text style={providerSettingsStyles.detail}>
              {t('provider.usage.reportedPartial')}
            </Text>
          ) : null}
        </>
      ) : null}
      {state ? (
        <Text
          // Refused and no data are the provider's answers; only a failed read is an error.
          accessibilityRole={failed ? 'alert' : undefined}
          style={[providerSettingsStyles.detail, failed && styles.failed]}
          testID="provider-reported-usage-state"
        >
          {state}
        </Text>
      ) : null}
      {costIsEarlier ? (
        <Text
          style={providerSettingsStyles.detail}
          testID="provider-reported-usage-earlier"
        >
          {t('provider.usage.reportedCostEarlier')}
        </Text>
      ) : null}
      {/* Beside an earlier cost, a second check time would read as that cost's time. */}
      {answer && !cost ? (
        <Text style={providerSettingsStyles.detail}>
          {t('provider.usage.reportedObserved', {
            time: formatDateTime(new Date(answer.observedAt)),
          })}
        </Text>
      ) : null}
      <Button
        title={t(
          view.checkedBefore
            ? 'provider.usage.reportedCheckAgain'
            : 'provider.usage.reportedCheck',
        )}
        busy={checking}
        disabled={checking || disabled}
        onPress={onCheck}
        style={styles.refreshAction}
        testID="provider-reported-usage-refresh"
      />
    </View>
  );
}

const styles = StyleSheet.create({
  group: { gap: appSpacing.sm },
  failed: { color: appColors.danger },
  // At the largest text sizes the label wraps, and the pill's corner curve cuts about
  // 28pt into the first line. The padding must stay wider than that.
  refreshAction: { paddingHorizontal: appSpacing.xxxl },
});
