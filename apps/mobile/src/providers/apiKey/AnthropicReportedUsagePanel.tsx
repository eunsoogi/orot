import {
  ProviderMonthlySpendLimit,
  ProviderSpendUnavailable,
} from '../ProviderMonthlySpendLimit';
import { t } from '../../i18n';
import { ProviderReportedCostSection } from '../ProviderReportedCostSection';
import type { ApiKeyCredentialStore } from './apiKeyCredentialStore';
import type { ApiKeyRouteActions } from './useApiKeyRouteActions';
import type { ApiHttpTransport } from './apiKeyProviderTypes';
import { useAnthropicReportedUsage } from './useAnthropicReportedUsage';
import type { ApiKeyAccountState } from './useApiKeyAccount';

/** Actual Messages API spending for the verified Default workspace. This is separate
 * from the credit meter; token and request counts are not credit balances. */
export function AnthropicReportedUsagePanel({
  store,
  transport,
  routeActions,
  accountAction,
}: {
  store: ApiKeyCredentialStore;
  transport?: ApiHttpTransport;
  routeActions: ApiKeyRouteActions;
  accountAction?: Pick<ApiKeyAccountState, 'pending' | 'isPending'>;
}) {
  const report = useAnthropicReportedUsage(
    store,
    routeActions,
    transport,
    accountAction,
  );
  if (!report.eligible) return <ProviderSpendUnavailable />;
  return (
    <>
      <ProviderReportedCostSection
        scope={t('provider.usage.reportedDefault')}
        view={report.view}
        disabled={report.disabled}
        onCheck={() => {
          report.refresh();
        }}
      />
      <ProviderMonthlySpendLimit
        receipt={report.spendLimit}
        checking={report.view.state === 'checking'}
        checkedBefore={report.view.checkedBefore}
      />
    </>
  );
}
