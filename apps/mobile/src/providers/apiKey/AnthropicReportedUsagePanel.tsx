import { t } from '../../i18n';
import { ProviderReportedCostSection } from '../ProviderReportedCostSection';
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
  return (
    <ProviderReportedCostSection
      scope={t('provider.usage.reportedDefault')}
      view={report.view}
      onCheck={() => {
        report.refresh();
      }}
    />
  );
}
