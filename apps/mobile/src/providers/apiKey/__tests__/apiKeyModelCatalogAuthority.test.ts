import {
  getGenericPassword,
  resetGenericPassword,
  setGenericPassword,
} from '../../../storage/deviceKeychain';
import {
  beginApiKeyAccountCatalogRefresh,
  readApiKeyAccountCatalog,
} from '../apiKeyAccountCatalog';
import { loadApiKeyModelCatalog } from '../apiKeyModelCatalog';
import { apiKeyProviders } from '../apiKeyProviderRegistry';
import { syntheticAnthropicModel } from '../testSupport/syntheticApiHttp';

jest.mock(
  '../../../storage/deviceKeychain',
  () =>
    require('../../../../test-support/keychainMock').syntheticKeychain().module,
);

const [anthropic, google] = apiKeyProviders;
const connected = {
  epoch: 'synthetic-browser-epoch',
  isCurrent: () => true,
  subscribe: () => () => undefined,
};
const carbon = { id: 'gemini-4-carbon', displayName: 'Carbon fixture' };
const neon = { id: 'gemini-4-neon', displayName: 'Neon fixture' };

it('stops a repeated cursor and never publishes a partial eligible catalog', async () => {
  const anthropicPage = {
    data: [syntheticAnthropicModel('cursor-loop')],
    has_more: true,
    last_id: 'cursor-loop',
  };
  const googlePage = {
    models: [
      {
        name: 'models/gemini-4-carbon',
        supportedGenerationMethods: ['generateContent'],
      },
    ],
    nextPageToken: 'cursor-loop',
  };
  for (const [descriptor, json] of [
    [anthropic!, anthropicPage],
    [google!, googlePage],
  ] as const) {
    const transport = jest.fn(async () => ({ status: 200, json }));
    await expect(
      loadApiKeyModelCatalog(descriptor, 'synthetic-not-a-key', {
        transport,
        requireComplete: true,
      }),
    ).resolves.toEqual({ ok: false, kind: 'malformed' });
    expect(transport).toHaveBeenCalledTimes(2);
  }
});

it('requiring a complete listing rejects a unique cursor after the checked page cap', async () => {
  let page = 0;
  const transport = jest.fn(async () => {
    const received = `cursor-${++page}`;
    return {
      status: 200,
      json: {
        data: [syntheticAnthropicModel(received)],
        has_more: true,
        last_id: received,
      },
    };
  });
  await expect(
    loadApiKeyModelCatalog(anthropic!, 'synthetic-not-a-key', {
      transport,
      requireComplete: true,
    }),
  ).resolves.toEqual({ ok: false, kind: 'malformed' });
  expect(transport).toHaveBeenCalledTimes(5);
});

it('leaves the Anthropic eligible terminal page and Google positive rows distinct', async () => {
  const rows = await loadApiKeyModelCatalog(anthropic!, 'synthetic-not-a-key', {
    requireComplete: true,
    transport: jest
      .fn()
      .mockResolvedValueOnce({
        status: 200,
        json: {
          data: [
            syntheticAnthropicModel('claude-deprecated', {
              lifecycle: 'deprecated',
            }),
            syntheticAnthropicModel('claude-retired', { lifecycle: 'retired' }),
          ],
          has_more: true,
          last_id: 'claude-retired',
        },
      })
      .mockResolvedValueOnce({
        status: 200,
        json: {
          data: [syntheticAnthropicModel('claude-active')],
          has_more: false,
        },
      }),
  });
  expect(rows).toMatchObject({
    ok: true,
    models: [{ id: 'claude-deprecated' }, { id: 'claude-active' }],
  });
  expect(google!.wire.parseModels({ nextPageToken: 4 })).toBeNull();
});

it('discards a superseded page before observation or its next request', async () => {
  let current = true;
  const observeModelPage = jest.fn();
  const transport = jest.fn(async () => {
    current = false;
    return {
      status: 200,
      json: { models: [], nextPageToken: 'never-requested' },
    };
  });
  await expect(
    loadApiKeyModelCatalog(google!, 'synthetic-not-a-key', {
      transport,
      observeModelPage,
      isCurrent: () => current,
      requireComplete: true,
    }),
  ).resolves.toEqual({ ok: false, kind: 'cancelled' });
  expect(transport).toHaveBeenCalledTimes(1);
  expect(observeModelPage).not.toHaveBeenCalled();
});

it('restores prior durable authority when Keychain completes a cancelled write', async () => {
  const service = google!.keychainService + '.model-catalog.v1';
  await resetGenericPassword({ service });
  const initial = beginApiKeyAccountCatalogRefresh(google!, connected);
  await expect(initial.remember([carbon])).resolves.toBe(true);
  const before = await getGenericPassword({ service });
  const controller = new AbortController();
  const put = jest.mocked(setGenericPassword);
  const original = put.getMockImplementation()!;
  put.mockImplementationOnce(async (...args) => {
    const result = await original(...args);
    controller.abort();
    return result;
  });
  const cancelled = beginApiKeyAccountCatalogRefresh(
    google!,
    connected,
    controller.signal,
  );
  await expect(cancelled.remember([neon])).resolves.toBe(false);
  await expect(getGenericPassword({ service })).resolves.toEqual(before);
  await expect(
    readApiKeyAccountCatalog(google!, connected),
  ).resolves.toMatchObject({ models: [carbon] });
});
