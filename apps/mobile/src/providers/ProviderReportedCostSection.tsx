import { StyleSheet, View } from 'react-native';
import { formatDateTime, t } from '../i18n';
import { AppButton as Button } from '../layout/AppButton';
import { AppText as Text } from '../layout/AppText';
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
}: {
  readonly scope: string;
  readonly view: ReportedCostView;
  readonly onCheck: () => void;
}) {
  const { cost, answer } = view;
  const state = stateText(view);
  const checking = view.state === 'checking';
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
          style={providerSettingsStyles.detail}
          testID="provider-reported-usage-state"
        >
          {state}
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
        disabled={checking}
        onPress={onCheck}
        testID="provider-reported-usage-refresh"
      />
    </View>
  );
}

const styles = StyleSheet.create({ group: { gap: appSpacing.sm } });
