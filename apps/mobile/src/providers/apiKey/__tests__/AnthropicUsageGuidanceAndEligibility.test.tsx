import '../../../../test-support/mocks/safeArea';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { Linking } from 'react-native';
import { mockKeychain } from '../testSupport/mockApiKeychain';
import { apiKeyProviderDescriptor } from '../apiKeyProviderRegistry';
import { createApiKeyCredentialStore } from '../apiKeyCredentialStore';
import { connectApiKey } from '../apiKeyConnection';
import { RegistryApiKeyAccountCard } from '../RegistryApiKeyAccountCard';
import type { ApiHttpRequest, ApiHttpResponse } from '../apiKeyProviderTypes';

const descriptor = apiKeyProviderDescriptor('anthropic-api')!;
const orgId = '12345678-1234-5678-1234-567812345678';
const workspaceId = 'wrkspc_default';
const now = Date.parse('2026-12-24T04:00:00Z');

const orgScopeRequired: ApiHttpResponse = {
  status: 400,
  json: {
    error: {
      type: 'invalid_request_error',
      message:
        'This API key is not scoped to a workspace, so this request must include the anthropic-workspace-id header with the ID of the workspace to use.',
    },
  },
};

const defaultWorkspacePage: ApiHttpResponse = {
  status: 200,
  accountIdentity: { organizationId: orgId },
  json: {
    data: [
      {
        type: 'workspace',
        id: workspaceId,
        name: 'Default',
        archived_at: null,
        user_profile_id: null,
      },
    ],
    has_more: false,
    first_id: workspaceId,
    last_id: workspaceId,
  },
};

const modelsOk = (scoped: boolean): ApiHttpResponse => ({
  status: 200,
  json: { data: [], has_more: false },
  accountIdentity: scoped
    ? { organizationId: orgId, workspaceId }
    : { organizationId: orgId },
});

const analyticsPage = (data: unknown[]): ApiHttpResponse => ({
  status: 200,
  accountIdentity: { organizationId: orgId },
  json: {
    data,
    has_more: false,
    next_page: null,
    data_refreshed_at: '2026-12-24T03:00:00Z',
  },
});

const periodRow = {
  group: { workspace_id: workspaceId, product: 'messages_api' },
  starting_at: '2026-12-01T00:00:00Z',
  ending_at: '2026-12-24T04:00:00Z',
};

beforeEach(() => {
  mockKeychain.items.clear();
  jest.spyOn(Date, 'now').mockReturnValue(now);
});

afterEach(() => jest.restoreAllMocks());

test('no-scope-picker and workspace-only keys stay usable, avoid reporting calls, and name the Console settings', async () => {
  const store = createApiKeyCredentialStore(descriptor);
  const transport = jest.fn(
    async (_request: ApiHttpRequest): Promise<ApiHttpResponse> =>
      modelsOk(false),
  );
  const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);

  expect(
    await connectApiKey(store, 'synthetic-workspace-key', { transport }),
  ).toMatchObject({ status: 'connected' });
  expect((await store.consentCredential())?.anthropicWorkspace).toBeUndefined();
  expect(transport).toHaveBeenCalledTimes(1);

  await render(
    <RegistryApiKeyAccountCard
      store={store}
      transport={transport}
      hideHeading
    />,
  );
  expect(await screen.findByTestId('provider-usage-billing')).toBeVisible();
  expect(screen.getByText('앱에서 사용량을 확인할 수 없어요.')).toBeVisible();
  expect(screen.queryByTestId('provider-reported-usage')).toBeNull();
  expect(screen.queryByRole('progressbar')).toBeNull();

  const text = screen
    .getAllByTestId('anthropic-api-notice')
    .map(line => String(line.props.children))
    .join('\n');
  expect(text).toContain('Linked account');
  expect(text).toContain('Scope');
  expect(text).not.toContain('계정 소유자');
  expect(text).toContain('그대로 쓸 수 있어요');
  expect(text).toContain('워크스페이스 전용 키');
  expect(text).toContain('조직 범위 키');
  expect(text).toContain('조회 권한');
  expect(text).toContain('크레딧 잔액과는 별개');
  expect(text).not.toContain('Organization으로 선택');
  expect(text).not.toContain('Personal key를 만들고');

  await fireEvent.press(screen.getByTestId('provider-usage-official'));
  await fireEvent.press(screen.getByTestId('provider-usage-official-credits'));
  expect(open.mock.calls).toEqual([
    ['https://platform.claude.com/spending/api-usage'],
    ['https://platform.claude.com/spending/billing'],
  ]);
  expect(transport).toHaveBeenCalledTimes(1);
});

test('organization key with analytics access reports spend separately from credits and retires on switch to workspace key', async () => {
  const store = createApiKeyCredentialStore(descriptor);
  const transport = jest.fn(
    async (request: ApiHttpRequest): Promise<ApiHttpResponse> => {
      if (request.url.includes('/workspaces?')) return defaultWorkspacePage;
      if (request.url.includes('/models?')) {
        return request.headers['anthropic-workspace-id'] === workspaceId
          ? modelsOk(true)
          : orgScopeRequired;
      }
      if (request.url.includes('/analytics/usage?')) {
        return analyticsPage([
          { ...periodRow, usage: { total_tokens: 500, requests: 3 } },
        ]);
      }
      return analyticsPage([
        { ...periodRow, cost: { amount: '245.000000', currency: 'USD' } },
      ]);
    },
  );

  expect(
    await connectApiKey(store, 'synthetic-org-key', { transport }),
  ).toMatchObject({ status: 'connected' });

  await render(
    <RegistryApiKeyAccountCard
      store={store}
      transport={transport}
      hideHeading
    />,
  );
  const refresh = await screen.findByTestId('provider-reported-usage-refresh');
  await fireEvent.press(refresh);

  await waitFor(() =>
    expect(
      screen.getByText('크레딧 적용 전 비용 USD 2.45000000'),
    ).toBeVisible(),
  );
  // Reported spend never fabricates a credit balance or progress meter.
  expect(screen.getByText('앱에서 사용량을 확인할 수 없어요.')).toBeVisible();
  expect(screen.queryByRole('progressbar')).toBeNull();

  // Switching to an ordinary workspace-only key retires organization reporting cleanly.
  await act(async () => {
    await store.saveKey('synthetic-workspace-key');
  });
  await waitFor(() =>
    expect(screen.queryByTestId('provider-reported-usage')).toBeNull(),
  );
  expect(screen.getByTestId('provider-usage-official')).toBeVisible();
  expect(screen.getByTestId('provider-usage-official-credits')).toBeVisible();
});

test('organization key without analytics access keeps connection usable and reports unavailable cost', async () => {
  const store = createApiKeyCredentialStore(descriptor);
  const transport = jest.fn(
    async (request: ApiHttpRequest): Promise<ApiHttpResponse> => {
      if (request.url.includes('/workspaces?')) return defaultWorkspacePage;
      if (request.url.includes('/models?')) {
        return request.headers['anthropic-workspace-id'] === workspaceId
          ? modelsOk(true)
          : orgScopeRequired;
      }
      return { status: 403, json: { error: { type: 'permission_error' } } };
    },
  );

  expect(
    await connectApiKey(store, 'synthetic-org-no-analytics', { transport }),
  ).toMatchObject({ status: 'connected' });

  await render(
    <RegistryApiKeyAccountCard
      store={store}
      transport={transport}
      hideHeading
    />,
  );
  const check = await screen.findByTestId('provider-reported-usage-refresh');
  const refused = '제공자가 비용 조회를 허용하지 않았어요.';
  expect(screen.getByText('아직 실제 비용을 확인하지 않았어요.')).toBeVisible();
  expect(screen.queryByText(refused)).toBeNull();
  await fireEvent.press(check);
  await waitFor(() => expect(screen.getByText(refused)).toBeVisible());
  expect(screen.queryByText('아직 실제 비용을 확인하지 않았어요.')).toBeNull();
  expect(await store.status()).toEqual({ connected: true });
  expect(screen.getByTestId('provider-usage-official')).toBeVisible();
  expect(screen.getByTestId('provider-usage-official-credits')).toBeVisible();
});
