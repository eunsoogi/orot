import type { LanguageModelRequest } from '@orot/model-runtime';
import { mockKeychain } from '../testSupport/mockApiKeychain';
import { apiKeyProviders } from '../apiKeyProviderRegistry';
import { createApiKeyCredentialStore } from '../apiKeyCredentialStore';
import { connectApiKey } from '../apiKeyConnection';
import { scopedApiKeyDescriptor } from '../anthropicWorkspaceScope';
import type { ApiHttpRequest, ApiHttpResponse } from '../apiKeyProviderTypes';

const descriptor = apiKeyProviders.find(item => item.id === 'anthropic-api')!;
const org = '12345678-1234-5678-1234-567812345678';
const workspace = 'wrkspc_default';
const oldWorkspace = 'wrkspc_other';
const row = (id: string, name: string) => ({
  type: 'workspace',
  id,
  name,
  archived_at: null,
  user_profile_id: null,
});
const page = (data: unknown[]) => ({
  status: 200,
  accountIdentity: { organizationId: org },
  json: { data, has_more: false, first_id: null, last_id: null },
});
const orgScope = {
  status: 400,
  json: {
    error: {
      type: 'invalid_request_error',
      message:
        'This API key is not scoped to a workspace, so this request must include the anthropic-workspace-id header with the ID of the workspace to use.',
    },
  },
};
const models = {
  status: 200,
  json: { data: [], has_more: false },
  accountIdentity: { organizationId: org, workspaceId: workspace },
};

beforeEach(() => mockKeychain.items.clear());

test('one submitted key verifies immutable default and persists only the same credential workspace', async () => {
  const store = createApiKeyCredentialStore(descriptor);
  const transport = jest
    .fn(async (_request: ApiHttpRequest): Promise<ApiHttpResponse> => models)
    .mockResolvedValueOnce(orgScope)
    .mockResolvedValueOnce(
      page([row(workspace, 'Default'), row(oldWorkspace, 'Other')]),
    );
  expect(
    await connectApiKey(store, 'synthetic-key', { transport }),
  ).toMatchObject({ status: 'connected' });
  expect((await store.consentCredential())?.anthropicWorkspace).toEqual({
    organizationId: org,
    workspaceId: workspace,
  });
  const requests = transport.mock.calls.map(([request]) => request);
  expect(requests[0]?.headers['anthropic-workspace-id']).toBeUndefined();
  expect(requests[1]?.headers['anthropic-workspace-id']).toBeUndefined();
  expect(requests[2]?.headers['anthropic-workspace-id']).toBe(workspace);
  expect(
    requests.every(
      request => request.headers.authorization === 'Bearer synthetic-key',
    ),
  ).toBe(true);
  expect(
    requests.every(
      request =>
        request.body === undefined && !request.url.includes('synthetic-key'),
    ),
  ).toBe(true);
  const scoped = scopedApiKeyDescriptor(descriptor, workspace);
  expect(
    scoped.wire.modelsRequest('synthetic-key').headers[
      'anthropic-workspace-id'
    ],
  ).toBe(workspace);
  expect(
    scoped.wire.reportModelRequest?.('synthetic-key', 'model')?.headers[
      'anthropic-workspace-id'
    ],
  ).toBe(workspace);
  expect(
    scoped.wire.search?.request('synthetic-key', 'model', 'synthetic', 23_456)
      .headers['anthropic-workspace-id'],
  ).toBe(workspace);
  expect(
    scoped.wire.photoRequest?.(
      'synthetic-key',
      'model',
      'synthetic',
      [],
      undefined,
      23_456,
    ).headers['anthropic-workspace-id'],
  ).toBe(workspace);
});

test('ordinary workspace key stays unchanged; ambiguous or wrong scope cannot replace stored key', async () => {
  const store = createApiKeyCredentialStore(descriptor);
  const transport = jest.fn(
    async (_request: ApiHttpRequest): Promise<ApiHttpResponse> => models,
  );
  expect(
    await connectApiKey(store, 'synthetic-old', { transport }),
  ).toMatchObject({ status: 'connected' });
  expect((await store.consentCredential())?.anthropicWorkspace).toBeUndefined();
  expect(transport).toHaveBeenCalledTimes(1);
  transport
    .mockResolvedValueOnce(orgScope)
    .mockResolvedValueOnce(
      page([row(workspace, 'Default'), row(oldWorkspace, 'Default')]),
    );
  expect(
    await connectApiKey(store, 'synthetic-new', { transport }),
  ).toMatchObject({ status: 'failed' });
  expect(await store.requestKey()).toBe('synthetic-old');
  transport
    .mockResolvedValueOnce(orgScope)
    .mockResolvedValueOnce(page([row(workspace, 'Default')]))
    .mockResolvedValueOnce({
      ...models,
      accountIdentity: { organizationId: org, workspaceId: oldWorkspace },
    });
  expect(
    await connectApiKey(store, 'synthetic-new', { transport }),
  ).toMatchObject({ status: 'failed' });
  expect(await store.requestKey()).toBe('synthetic-old');
});

test('all generative, inline document and stream builders add the same bound header without changing payload', () => {
  const wire = descriptor.wire;
  const scoped = scopedApiKeyDescriptor(descriptor, workspace).wire;
  const request: LanguageModelRequest = {
    messages: [{ role: 'user', content: 'Synthetic question' }],
    maxOutputTokens: 512,
  };
  const document = {
    mediaType: 'application/pdf' as const,
    base64: 'c3ludGhldGlj',
    byteCount: 9,
  };
  const key = 'synthetic-key';
  const model = 'claude-synthetic';
  const pairs = [
    [
      wire.generateRequest(key, model, request),
      scoped.generateRequest(key, model, request),
    ],
    [
      wire.generateRequest(key, model, request, document),
      scoped.generateRequest(key, model, request, document),
    ],
    [
      wire.stream!.request(key, model, request, document),
      scoped.stream!.request(key, model, request, document),
    ],
    [wire.modelsRequest(key, 'cursor'), scoped.modelsRequest(key, 'cursor')],
  ];
  for (const [ordinary, bound] of pairs) {
    expect(bound).toEqual({
      ...ordinary,
      headers: { ...ordinary!.headers, 'anthropic-workspace-id': workspace },
    });
    expect(ordinary!.headers['anthropic-workspace-id']).toBeUndefined();
  }
});

test('workspace listing has to provide the current exact organization on every page', async () => {
  const store = createApiKeyCredentialStore(descriptor);
  const transport = jest.fn(
    async (_request: ApiHttpRequest): Promise<ApiHttpResponse> => models,
  );
  transport.mockResolvedValueOnce(orgScope).mockResolvedValueOnce({
    ...page([row(workspace, 'Default')]),
    accountIdentity: undefined,
  });
  expect(
    await connectApiKey(store, 'synthetic-key', { transport }),
  ).toMatchObject({ status: 'failed' });
  expect(await store.requestKey()).toBeNull();
  const first = {
    status: 200,
    accountIdentity: { organizationId: org },
    json: {
      data: [row(workspace, 'Default')],
      has_more: true,
      last_id: workspace,
    },
  };
  transport
    .mockResolvedValueOnce(orgScope)
    .mockResolvedValueOnce(first)
    .mockResolvedValueOnce({
      ...page([row(oldWorkspace, 'Other')]),
      accountIdentity: {
        organizationId: 'ffffffff-1234-5678-1234-567812345678',
      },
    });
  expect(
    await connectApiKey(store, 'synthetic-key', { transport }),
  ).toMatchObject({ status: 'failed' });
  expect(await store.requestKey()).toBeNull();
});

test('route departure during default lookup does not dispatch scoped metadata or replace working key', async () => {
  const store = createApiKeyCredentialStore(descriptor);
  await store.saveKey('synthetic-old');
  let current = true;
  const transport = jest
    .fn(async (_request: ApiHttpRequest): Promise<ApiHttpResponse> => models)
    .mockResolvedValueOnce(orgScope)
    .mockImplementationOnce(async () => {
      current = false;
      return page([row(workspace, 'Default')]);
    });
  expect(
    await connectApiKey(store, 'synthetic-new', {
      transport,
      isCurrent: () => current,
    }),
  ).toMatchObject({ status: 'failed' });
  expect(await store.requestKey()).toBe('synthetic-old');
  expect(transport).toHaveBeenCalledTimes(2);
});
