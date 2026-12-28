import {
  act,
  render,
  screen,
  fireEvent,
  waitFor,
} from '@testing-library/react-native';
import { mockKeychain } from '../testSupport/mockApiKeychain';
import { apiKeyProviders } from '../apiKeyProviderRegistry';
import { createApiKeyCredentialStore } from '../apiKeyCredentialStore';
import { useApiKeyRouteActions } from '../useApiKeyRouteActions';
import type { NavigationRouteOwnership } from '../../../navigation/navigationRouteContracts';
import { AnthropicReportedUsagePanel } from '../AnthropicReportedUsagePanel';
import type { ApiHttpRequest, ApiHttpResponse } from '../apiKeyProviderTypes';

const organizationId = '12345678-1234-5678-1234-567812345678';
const workspaceId = 'wrkspc_default';
const now = Date.parse('2026-12-24T04:00:00Z');
const descriptor = apiKeyProviders.find(item => item.id === 'anthropic-api')!;
const row = {
  group: { workspace_id: workspaceId, product: 'messages_api' },
  starting_at: '2026-12-01T00:00:00Z',
  ending_at: '2026-12-24T04:00:00Z',
};
const response = (data: unknown[]) => ({
  status: 200,
  accountIdentity: { organizationId },
  json: {
    data,
    has_more: false,
    next_page: null,
    data_refreshed_at: '2026-12-24T03:00:00Z',
  },
});
const makeTransport = (costReply?: ApiHttpResponse) =>
  jest.fn(async (request: ApiHttpRequest): Promise<ApiHttpResponse> => {
    if (request.url.includes('/models?'))
      return {
        status: 200,
        json: { data: [], has_more: false },
        accountIdentity: { organizationId, workspaceId },
      };
    return request.url.includes('/usage?')
      ? response([{ ...row, usage: { total_tokens: 321, requests: 4 } }])
      : (costReply ??
          response([
            { ...row, cost: { amount: '123.450000', currency: 'USD' } },
          ]));
  });

function Panel(props: {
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

beforeEach(() => {
  mockKeychain.items.clear();
  jest.spyOn(Date, 'now').mockReturnValue(now);
});
afterEach(() => jest.restoreAllMocks());

test('one existing connection displays cost, not token or request counts, on refresh and retires them on key replacement', async () => {
  const store = createApiKeyCredentialStore(descriptor);
  await store.saveKey('synthetic-key', { organizationId, workspaceId });
  const transport = makeTransport();
  await render(<Panel store={store} transport={transport} />);
  const button = await screen.findByTestId('provider-reported-usage-refresh');
  expect(transport).not.toHaveBeenCalled();
  await fireEvent.press(button);
  await waitFor(() =>
    expect(
      screen.getByText('크레딧 적용 전 비용 USD 1.23450000'),
    ).toBeVisible(),
  );
  expect(screen.queryByText('요청 4건')).toBeNull();
  expect(screen.queryByText('토큰 321개')).toBeNull();
  expect(screen.queryByRole('progressbar')).toBeNull();
  expect(transport).toHaveBeenCalledTimes(3);
  await act(async () => {
    await store.saveKey('synthetic-new');
  });
  expect(screen.queryByText('크레딧 적용 전 비용 USD 1.23450000')).toBeNull();
  expect(screen.queryByTestId('provider-reported-usage-refresh')).toBeNull();
  expect(transport).toHaveBeenCalledTimes(3);
});

test('retained route departure aborts pending refresh and a late response never resumes or replaces last result', async () => {
  const store = createApiKeyCredentialStore(descriptor);
  await store.saveKey('synthetic-key', { organizationId, workspaceId });
  const listeners = new Set<() => void>();
  let current = true;
  const ownership: NavigationRouteOwnership = {
    isCurrent: () => current,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
  const transport = makeTransport();
  await render(
    <Panel store={store} transport={transport} ownership={ownership} />,
  );
  const button = await screen.findByTestId('provider-reported-usage-refresh');
  await fireEvent.press(button);
  await waitFor(() =>
    expect(
      screen.getByText('크레딧 적용 전 비용 USD 1.23450000'),
    ).toBeVisible(),
  );
  let release: ((value: ApiHttpResponse) => void) | undefined;
  transport.mockImplementationOnce(
    () =>
      new Promise(resolve => {
        release = resolve;
      }),
  );
  await fireEvent.press(button);
  await waitFor(() => expect(transport).toHaveBeenCalledTimes(4));
  await act(async () => {
    current = false;
    listeners.forEach(listener => listener());
    current = true;
    listeners.forEach(listener => listener());
    release?.({
      status: 200,
      json: { data: [], has_more: false },
      accountIdentity: { organizationId, workspaceId },
    });
  });
  expect(screen.getByText('크레딧 적용 전 비용 USD 1.23450000')).toBeVisible();
  expect(transport).toHaveBeenCalledTimes(4);
});

test('unavailable cost does not substitute token or request metrics for credits', async () => {
  const store = createApiKeyCredentialStore(descriptor);
  await store.saveKey('synthetic-key', { organizationId, workspaceId });
  const transport = makeTransport({ status: 403, json: {} });
  await render(<Panel store={store} transport={transport} />);
  await fireEvent.press(
    await screen.findByTestId('provider-reported-usage-refresh'),
  );
  await waitFor(() => expect(screen.getByText(/에 확인$/)).toBeVisible());
  expect(transport).toHaveBeenCalledTimes(3);
  expect(
    screen.getByText('앱에서 실제 비용을 확인할 수 없어요.'),
  ).toBeVisible();
  expect(screen.queryByText('요청 4건')).toBeNull();
  expect(screen.queryByText('토큰 321개')).toBeNull();
  expect(screen.queryByRole('progressbar')).toBeNull();
});
