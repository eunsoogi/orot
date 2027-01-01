import { mockKeychain } from '../testSupport/mockApiKeychain';
import { apiKeyProviders } from '../apiKeyProviderRegistry';
import { createApiKeyCredentialStore } from '../apiKeyCredentialStore';
import { readAnthropicOrganizationAnalytics } from '../anthropicOrganizationAnalytics';
import { createProviderUsageOwner } from '../../providerUsage';
import { currentProviderReportedUsage } from '../../providerReportedUsage';
import type { ApiHttpRequest, ApiHttpResponse } from '../apiKeyProviderTypes';

const org = '12345678-1234-5678-1234-567812345678';
const workspace = 'wrkspc_default';
const period = {
  startingAt: '2026-11-01T00:00:00Z',
  endingAt: '2026-12-01T00:00:00Z',
};
const now = () => Date.parse('2026-12-24T04:00:00Z');
const row = {
  group: {
    organization_id: null,
    workspace_id: workspace,
    product: 'messages_api',
  },
  starting_at: period.startingAt,
  ending_at: period.endingAt,
};
const page = (data: unknown[]) => ({
  status: 200,
  accountIdentity: { organizationId: org },
  json: {
    data,
    has_more: false,
    next_page: null,
    data_refreshed_at: '2026-12-02T00:00:00Z',
  },
});
const usage = page([{ ...row, usage: { total_tokens: 321, requests: 4 } }]);
const cost = page([
  { ...row, cost: { amount: '123.450000', currency: 'USD' } },
]);

async function setup(scoped = true) {
  const descriptor = apiKeyProviders.find(item => item.id === 'anthropic-api')!;
  const store = createApiKeyCredentialStore(descriptor);
  await store.saveKey(
    'synthetic-key',
    scoped ? { organizationId: org, workspaceId: workspace } : undefined,
  );
  const epoch = (await store.consentCredential())!.epoch;
  const owner = createProviderUsageOwner('anthropic-api');
  let active = true;
  const identityTransport = jest.fn(
    async (_: ApiHttpRequest): Promise<ApiHttpResponse> => ({
      status: 200,
      json: { data: [], has_more: false },
      accountIdentity: { organizationId: org, workspaceId: workspace },
    }),
  );
  const reportingTransport = jest.fn(
    async (request: ApiHttpRequest): Promise<ApiHttpResponse> =>
      request.url.includes('/spend_limits?')
        ? {
            status: 200,
            accountIdentity: { organizationId: org },
            json: { data: [], next_page: null },
          }
        : request.url.includes('/usage?')
          ? usage
          : cost,
  );
  const read = () =>
    readAnthropicOrganizationAnalytics({
      inferenceEpoch: epoch,
      owner,
      ownerCurrent: () => active,
      store,
      period,
      now,
      actionCurrent: () => true,
      signal: new AbortController().signal,
      identityTransport,
      reportingTransport,
    });
  return {
    store,
    owner,
    identityTransport,
    reportingTransport,
    read,
    retire: () => {
      active = false;
    },
  };
}

beforeEach(() => mockKeychain.items.clear());

test('same verified key uses exact workspace header on metadata and none on narrow Admin Analytics', async () => {
  const f = await setup();
  const result = await f.read();
  expect(result?.readings).toMatchObject([
    {
      kind: 'usage',
      status: 'available',
      metrics: [
        { kind: 'tokens', amount: '321' },
        { kind: 'requests', amount: '4' },
      ],
    },
    {
      kind: 'cost',
      status: 'available',
      metrics: [
        { kind: 'cost_before_credits', amount: '1.23450000', currency: 'USD' },
      ],
    },
  ]);
  const identity = f.identityTransport.mock.calls[0]![0];
  expect(identity.headers['anthropic-workspace-id']).toBe(workspace);
  expect(identity.headers.authorization).toBe('Bearer synthetic-key');
  expect(f.reportingTransport).toHaveBeenCalledTimes(3);
  for (const [request] of f.reportingTransport.mock.calls.filter(([call]) =>
    call.url.includes('/analytics/'),
  )) {
    expect(request.headers.authorization).toBe('Bearer synthetic-key');
    expect(request.headers['anthropic-workspace-id']).toBeUndefined();
    expect(request.url).not.toContain('synthetic-key');
    const query = new URLSearchParams(request.url.split('?')[1]);
    expect(query.getAll('workspace_ids[]')).toEqual([workspace]);
    expect(query.getAll('products[]')).toEqual(['messages_api']);
    expect(query.getAll('group_by[]')).toEqual(['workspace_id', 'product']);
    expect(query.has('organization_ids[]')).toBe(false);
  }
  expect(currentProviderReportedUsage(f.owner, result, now())).toBe(result);
  expect(mockKeychain.items.size).toBe(1);
  f.retire();
  expect(currentProviderReportedUsage(f.owner, result, now())).toBeUndefined();
});

test('old workspace key has no reporting capability; actual access failure never probes cost', async () => {
  const old = await setup(false);
  expect(await old.read()).toBeUndefined();
  expect(old.identityTransport).not.toHaveBeenCalled();
  expect(old.reportingTransport).not.toHaveBeenCalled();
  const f = await setup();
  f.reportingTransport.mockResolvedValueOnce({ status: 403, json: {} });
  expect((await f.read())?.readings).toEqual([
    { kind: 'usage', status: 'unavailable', reason: 'access' },
    { kind: 'cost', status: 'unavailable', reason: 'access' },
  ]);
  expect(f.reportingTransport).toHaveBeenCalledTimes(2);
  expect(f.reportingTransport.mock.calls[1]?.[0].url).toContain(
    '/spend_limits?',
  );
});

test('foreign identity or grouped source, and replaced key during read, cannot publish', async () => {
  const f = await setup();
  f.identityTransport.mockResolvedValueOnce({
    status: 200,
    json: { data: [], has_more: false },
    accountIdentity: { organizationId: org, workspaceId: 'wrkspc_foreign' },
  });
  expect(await f.read()).toBeUndefined();
  expect(f.reportingTransport).not.toHaveBeenCalled();
  f.reportingTransport.mockResolvedValueOnce(
    page([
      {
        ...row,
        group: { ...row.group, workspace_id: 'wrkspc_foreign' },
        usage: { total_tokens: 1 },
      },
    ]),
  );
  expect(await f.read()).toBeUndefined();
  f.reportingTransport.mockImplementationOnce(async () => {
    await f.store.saveKey('synthetic-new');
    return usage;
  });
  expect(await f.read()).toBeUndefined();
});

test('organization identity must be present on each aggregate success page before displaying counts', async () => {
  const f = await setup();
  f.reportingTransport.mockResolvedValueOnce({
    ...usage,
    accountIdentity: undefined,
  });
  expect(await f.read()).toBeUndefined();
  f.reportingTransport
    .mockResolvedValueOnce({
      status: 200,
      accountIdentity: { organizationId: org },
      json: {
        data: [],
        has_more: true,
        next_page: 'cursor',
        data_refreshed_at: '2026-12-02T00:00:00Z',
      },
    })
    .mockResolvedValueOnce({
      ...usage,
      accountIdentity: {
        organizationId: 'ffffffff-1234-5678-1234-567812345678',
      },
    });
  expect(await f.read()).toBeUndefined();
  expect(f.reportingTransport).toHaveBeenCalledTimes(3);
});
