import { anthropicMessagesWire } from '../anthropicMessagesWire';
import {
  fetchAnthropicAccountIdentityTransport,
  fetchAnthropicOrganizationTransport,
  fetchApiHttpTransport,
} from '../apiKeyHttp';

const request = anthropicMessagesWire.modelsRequest('synthetic-key');
const json = { data: [], has_more: false };
const mockResponse = (overrides: Partial<Response> = {}): Response =>
  ({
    status: 200,
    url: request.url,
    redirected: false,
    json: async () => json,
    headers: {
      get: (name: string) =>
        (
          ({
            'anthropic-organization-id': 'synthetic-org',
            'anthropic-workspace-id': 'synthetic-workspace',
            'x-unrelated': 'synthetic-unrelated',
          }) as Record<string, string>
        )[name] ?? null,
    } as Headers,
    ...overrides,
  }) as Response;

afterEach(() => jest.restoreAllMocks());

test('only dedicated successful metadata read exposes allowlisted scope headers', async () => {
  const fetcher = jest
    .spyOn(globalThis, 'fetch')
    .mockResolvedValue(mockResponse());
  expect(await fetchAnthropicAccountIdentityTransport(request)).toMatchObject({
    status: 200,
    json,
    accountIdentity: {
      organizationId: 'synthetic-org',
      workspaceId: 'synthetic-workspace',
    },
  });
  expect(fetcher).toHaveBeenCalledWith(
    request.url,
    expect.objectContaining({ redirect: 'error' }),
  );
  expect(await fetchApiHttpTransport(request)).toEqual({ status: 200, json });
  fetcher.mockResolvedValueOnce(mockResponse({ status: 403 }));
  const refused = await fetchAnthropicAccountIdentityTransport(request);
  expect(refused).toMatchObject({ status: 403, json });
  expect(refused.accountIdentity).toBeUndefined();
});

test('invalid route, redirect and sanitized network error cannot disclose response identity', async () => {
  const fetcher = jest
    .spyOn(globalThis, 'fetch')
    .mockResolvedValue(mockResponse());
  await expect(
    fetchAnthropicAccountIdentityTransport({
      ...request,
      url: 'https://api.anthropic.com/v1/messages',
    }),
  ).rejects.toThrow('invalid-request');
  expect(fetcher).not.toHaveBeenCalled();
  fetcher.mockResolvedValueOnce(mockResponse({ redirected: true }));
  await expect(fetchAnthropicAccountIdentityTransport(request)).rejects.toThrow(
    'network',
  );
  fetcher.mockResolvedValueOnce(
    mockResponse({ url: 'https://api.anthropic.com/v1/messages' }),
  );
  await expect(fetchAnthropicAccountIdentityTransport(request)).rejects.toThrow(
    'network',
  );
  fetcher.mockRejectedValueOnce(new Error('synthetic private error'));
  await expect(fetchAnthropicAccountIdentityTransport(request)).rejects.toThrow(
    'API connection failed: network',
  );
});

test('dedicated Admin reporting and workspace-list metadata use only allowlisted GET routes and org header', async () => {
  const admin = {
    ...request,
    url: 'https://api.anthropic.com/v1/organizations/workspaces?include_default=true',
  };
  const fetcher = jest.spyOn(globalThis, 'fetch').mockResolvedValue(
    mockResponse({
      url: admin.url,
      headers: {
        get: (name: string) =>
          name === 'anthropic-organization-id' ? 'synthetic-org' : null,
      } as Headers,
    }),
  );
  expect(await fetchAnthropicOrganizationTransport(admin)).toEqual({
    status: 200,
    json,
    accountIdentity: {
      organizationId: 'synthetic-org',
      workspaceId: undefined,
    },
  });
  expect(await fetchApiHttpTransport(admin)).toEqual({ status: 200, json });
  await expect(
    fetchAnthropicOrganizationTransport({
      ...admin,
      url: 'https://api.anthropic.com/v1/organizations/api_keys',
    }),
  ).rejects.toThrow('invalid-request');
  expect(fetcher).toHaveBeenCalledTimes(2);
});

test('monthly spend transport allows only an exact workspace GET on the official host', async () => {
  const url =
    'https://api.anthropic.com/v1/organizations/spend_limits?scope_type%5B%5D=workspace&workspace_id=wrkspc_default';
  const allowed = { ...request, url };
  const fetcher = jest.spyOn(globalThis, 'fetch').mockResolvedValue(
    mockResponse({
      url,
      headers: {
        get: (name: string) =>
          name === 'anthropic-organization-id' ? 'synthetic-org' : null,
      } as Headers,
    }),
  );
  expect(await fetchAnthropicOrganizationTransport(allowed)).toMatchObject({
    status: 200,
    accountIdentity: { organizationId: 'synthetic-org' },
  });
  expect(fetcher).toHaveBeenCalledTimes(1);
  for (const invalid of [
    { ...allowed, method: 'POST' as const },
    { ...allowed, url: url.replace('scope_type%5B%5D=workspace&', '') },
    {
      ...allowed,
      url: url.replace('workspace_id=wrkspc_default', 'workspace_id=all'),
    },
    { ...allowed, url: url + '&workspace_id=wrkspc_other' },
    { ...allowed, url: url + '&scope_type%5B%5D=organization' },
    { ...allowed, url: url + '&organization_id=foreign' },
    {
      ...allowed,
      url: url.replace(
        'https://api.anthropic.com/',
        'https://foreign.invalid/',
      ),
    },
  ])
    await expect(fetchAnthropicOrganizationTransport(invalid)).rejects.toThrow(
      'invalid-request',
    );
  expect(fetcher).toHaveBeenCalledTimes(1);
});
