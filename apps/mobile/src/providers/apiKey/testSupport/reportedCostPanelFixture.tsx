import { within, act, render, screen } from '@testing-library/react-native';
import { formatDateTime } from '../../../i18n';
import type { NavigationRouteOwnership } from '../../../navigation/navigationRouteContracts';
import { AnthropicReportedUsagePanel } from '../AnthropicReportedUsagePanel';
import { RegistryApiKeyAccountCard } from '../RegistryApiKeyAccountCard';
import { createApiKeyCredentialStore } from '../apiKeyCredentialStore';
import { apiKeyProviders } from '../apiKeyProviderRegistry';
import type { ApiHttpRequest, ApiHttpResponse } from '../apiKeyProviderTypes';
import { useApiKeyRouteActions } from '../useApiKeyRouteActions';

/** Synthetic replies and helpers for the reported cost panel. No request leaves the test. */
export const organizationId = '12345678-1234-5678-1234-567812345678';
export const workspaceId = 'wrkspc_default';
export const now = Date.parse('2026-12-24T04:00:00Z');
export const descriptor = apiKeyProviders.find(
  item => item.id === 'anthropic-api',
)!;
export const row = {
  group: { workspace_id: workspaceId, product: 'messages_api' },
  starting_at: '2026-12-01T00:00:00Z',
  ending_at: '2026-12-24T04:00:00Z',
};
export const response = (data: unknown[]) => ({
  status: 200,
  accountIdentity: { organizationId },
  json: {
    data,
    has_more: false,
    next_page: null,
    data_refreshed_at: '2026-12-24T03:00:00Z',
  },
});
export const makeTransport = (costReply?: ApiHttpResponse) =>
  jest.fn(
    async (
      request: ApiHttpRequest,
      _signal?: AbortSignal,
    ): Promise<ApiHttpResponse> => {
      if (request.url.includes('/models?'))
        return {
          status: 200,
          json: { data: [], has_more: false },
          accountIdentity: { organizationId, workspaceId },
        };
      if (request.url.includes('/spend_limits?'))
        return {
          status: 200,
          accountIdentity: { organizationId },
          json: { data: [], next_page: null },
        };
      return request.url.includes('/usage?')
        ? response([{ ...row, usage: { total_tokens: 321, requests: 4 } }])
        : (costReply ??
            response([
              { ...row, cost: { amount: '123.450000', currency: 'USD' } },
            ]));
    },
  );

export function Panel(props: {
  store: ReturnType<typeof createApiKeyCredentialStore>;
  transport: ReturnType<typeof makeTransport>;
  ownership?: NavigationRouteOwnership;
}) {
  const routeActions = useApiKeyRouteActions(true, props.ownership);
  return (
    <AnthropicReportedUsagePanel
      store={props.store}
      transport={props.transport}
      routeActions={routeActions}
    />
  );
}

export const notChecked = '아직 실제 비용을 확인하지 않았어요.';
export const checking = '실제 비용을 확인하고 있어요.';
export const refused = '제공자가 비용 조회를 허용하지 않았어요.';
export const failed = '실제 비용을 불러오지 못했어요.';
export const earlier = '위 비용은 이전에 확인한 값이에요.';
export const costText = '크레딧 적용 전 비용 USD 1.23450000';
export const at = (time: string | number) => formatDateTime(new Date(time));
export const periodText = `${at('2026-12-01T00:00:00Z')} ~ ${at('2026-12-24T04:00:00Z')}`;
export const noData = `${periodText} 기간에는 제공자가 알려 준 비용이 없어요.`;
export const refusedReply: ApiHttpResponse = { status: 403, json: {} };
export const emptyReply: ApiHttpResponse = {
  status: 200,
  accountIdentity: { organizationId },
  json: { data: [], has_more: false, next_page: null, data_refreshed_at: null },
};

/** Every visible line in reading order, without the action label. */
export const panelTexts = () =>
  within(screen.getByTestId('provider-reported-usage'))
    .getAllByText(/./)
    .map(node => String(node.props.children))
    .filter(text => !/^실제 비용 (다시 )?확인$/.test(text));
export const heading = [
  '실제 API 비용',
  '기본 워크스페이스의 Messages API 비용이에요.',
];
export const reportedLines = [
  ...heading,
  periodText,
  `${at(now)}에 확인`,
  costText,
  `제공자 집계 갱신: ${at('2026-12-24T03:00:00Z')}`,
  '아직 집계되지 않은 시간이 있어요.',
];
export const action = () =>
  screen.getByTestId('provider-reported-usage-refresh');

export async function openPanel(
  transport: ReturnType<typeof makeTransport>,
  account = false,
) {
  const store = createApiKeyCredentialStore(descriptor);
  await store.saveKey('synthetic-key', { organizationId, workspaceId });
  await render(
    account ? (
      <RegistryApiKeyAccountCard
        store={store}
        transport={transport}
        hideHeading
      />
    ) : (
      <Panel store={store} transport={transport} />
    ),
  );
  await screen.findByTestId('provider-reported-usage');
  return store;
}

/** Holds the next request until the test releases it. */
export function holdNext(transport: ReturnType<typeof makeTransport>) {
  let release!: (value: ApiHttpResponse) => void;
  transport.mockImplementationOnce(
    () => new Promise<ApiHttpResponse>(resolve => (release = resolve)),
  );
  return (value: ApiHttpResponse) => act(async () => release(value));
}
export const identityReply: ApiHttpResponse = {
  status: 200,
  json: { data: [], has_more: false },
  accountIdentity: { organizationId, workspaceId },
};
