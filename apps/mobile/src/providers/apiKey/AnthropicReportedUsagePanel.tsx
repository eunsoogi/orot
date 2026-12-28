import { StyleSheet, View } from 'react-native';
import { formatDateTime, t } from '../../i18n';
import { AppText as Text } from '../../layout/AppText';
import { AppButton as Button } from '../../layout/AppButton';
import { providerSettingsStyles } from '../../layout/providerSettingsPresentation';
import { appSpacing } from '../../layout/appSpacing';
import type { ApiKeyCredentialStore } from './apiKeyCredentialStore';
import type { ApiKeyRouteActions } from './useApiKeyRouteActions';
import type { ApiHttpTransport } from './apiKeyProviderTypes';
import { useAnthropicReportedUsage } from './useAnthropicReportedUsage';

/** Actual Messages API spending for the verified Default workspace. This is separate
 * from the credit meter; token and request counts are not credit balances. */
export function AnthropicReportedUsagePanel({
  store,
  transport,
  routeActions,
}: {
  store: ApiKeyCredentialStore;
  transport?: ApiHttpTransport;
  routeActions: ApiKeyRouteActions;
}) {
  const report = useAnthropicReportedUsage(store, routeActions, transport);
  if (!report.eligible) return null;
  const snapshot = report.snapshot;
  const cost = snapshot?.readings.find(reading => reading.kind === 'cost');
  const metric =
    cost?.status === 'available'
      ? cost.metrics.find(item => item.kind === 'cost_before_credits')
      : undefined;
  return (
    <View style={styles.group} testID="provider-reported-usage">
      <Text>{t('provider.usage.reportedTitle')}</Text>
      <Text style={providerSettingsStyles.detail}>
        {t('provider.usage.reportedDefault')}
      </Text>
      {snapshot ? (
        <>
          <Text style={providerSettingsStyles.detail}>
            {t('provider.usage.reportedPeriod', {
              start: formatDateTime(new Date(snapshot.period.startingAt)),
              end: formatDateTime(new Date(snapshot.period.endingAt)),
            })}
          </Text>
          <Text style={providerSettingsStyles.detail}>
            {t('provider.usage.reportedObserved', {
              time: formatDateTime(new Date(snapshot.observedAt)),
            })}
          </Text>
          {cost?.status === 'available' && metric ? (
            <>
              <Text>
                {t('provider.usage.reportedCost', {
                  value: metric.currency + ' ' + metric.amount,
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
          ) : (
            <Text style={providerSettingsStyles.detail}>
              {t(
                cost?.status === 'failed'
                  ? 'provider.usage.reportedCostFailed'
                  : 'provider.usage.reportedCostUnavailable',
              )}
            </Text>
          )}
        </>
      ) : (
        <Text style={providerSettingsStyles.detail}>
          {t(
            report.failed
              ? 'provider.usage.reportedCostFailed'
              : 'provider.usage.reportedCostUnavailable',
          )}
        </Text>
      )}
      <Button
        title={t('provider.usage.reportedRefresh')}
        busy={report.busy}
        disabled={report.busy}
        onPress={() => {
          report.refresh();
        }}
        testID="provider-reported-usage-refresh"
      />
    </View>
  );
}

const styles = StyleSheet.create({ group: { gap: appSpacing.sm } });
