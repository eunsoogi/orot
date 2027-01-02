import { apiKeyProviderDescriptor } from '../../apiKeyProviderRegistry';
import { loadApiKeyCatalogOptions } from '../../apiKeySelectionOptions';
import type { ApiKeyCredentialStore } from '../../apiKeyCredentialStore';
import type {
  ApiHttpResponse,
  ApiHttpTransport,
} from '../../apiKeyProviderTypes';
import { deferred } from '../../../../../test-support/deferred';
import {
  readGeminiDecisionCatalog,
  readGeminiDecisionCatalogRows,
} from '../decisionCatalog';

jest.mock(
  '../../../../storage/deviceKeychain',
  () =>
    require('../../../../../test-support/keychainMock').syntheticKeychain()
      .module,
);

const id = 'gemini-decision-2';
const gemini = apiKeyProviderDescriptor('gemini-api')!;
let activeEpoch = 'a'.repeat(64);
const store = () => {
  const captured = activeEpoch;
  return {
    consentCredential: async () => ({
      epoch: captured,
      isCurrent: () => captured === activeEpoch,
      subscribe: () => () => {},
    }),
    requestKey: async () => 'synthetic-google-test-key',
  } as Pick<ApiKeyCredentialStore, 'consentCredential' | 'requestKey'>;
};
const storeFor = () => store() as ApiKeyCredentialStore;
const models = (...ids: string[]) =>
  ids.map(model => ({
    name: 'models/' + model,
    supportedGenerationMethods: ['generateContent'],
  }));
const validCatalog = (model = id): ApiHttpResponse => ({
  status: 200,
  json: { models: models(model, 'gemini-4-carbon') },
});
const invalidKey: ApiHttpResponse = {
  status: 400,
  json: { error: { details: [{ reason: 'API_KEY_INVALID' }] } },
};
const noPermission: ApiHttpResponse = {
  status: 403,
  json: { error: { status: 'PERMISSION_DENIED' } },
};
const refresh = (transport: ApiHttpTransport) =>
  loadApiKeyCatalogOptions(gemini, {
    storeFor,
    transport,
    explicitRefreshProvider: gemini.id,
  });

async function deferredRefresh() {
  const requested = deferred();
  const response = deferred<ApiHttpResponse>();
  const pending = refresh(() => {
    requested.resolve();
    return response.promise;
  });
  await requested.promise;
  return { pending, complete: response.resolve };
}

test('only explicit Gemini refresh records exactly returned rows before the GenerateContent filter, with same-key retention', async () => {
  const key = (await store().consentCredential())!;
  const list = jest.fn(async () => ({
    status: 200,
    json: {
      models: [
        {
          name: 'models/' + id,
          displayName: 'Returned Decision label',
          supportedGenerationMethods: [],
        },
      ],
    },
  }));
  await loadApiKeyCatalogOptions(gemini, { storeFor, transport: list });
  expect(await readGeminiDecisionCatalog(key)).toBeUndefined();
  expect(list).toHaveBeenCalledTimes(0);
  const read = await loadApiKeyCatalogOptions(gemini, {
    storeFor,
    transport: list,
    explicitRefreshProvider: gemini.id,
  });
  expect(list).toHaveBeenCalledTimes(1);
  expect(read.options).toHaveLength(0); // Decisions is never claimed to be GenerateContent.
  const found = await readGeminiDecisionCatalog(key);
  expect(found?.row).toEqual({ id, displayName: 'Returned Decision label' });
  expect(list).toHaveBeenCalledTimes(1); // Revisit did not issue a request.
  const unavailable = jest.fn(async () => {
    throw new Error('offline');
  });
  await loadApiKeyCatalogOptions(gemini, {
    storeFor,
    transport: unavailable,
    explicitRefreshProvider: gemini.id,
  });
  expect(found?.isCurrent()).toBe(true);
  expect((await readGeminiDecisionCatalog(key))?.row.id).toBe(id);
  const missing = jest.fn(async () => ({ status: 200, json: { models: [] } }));
  await loadApiKeyCatalogOptions(gemini, {
    storeFor,
    transport: missing,
    explicitRefreshProvider: gemini.id,
  });
  expect(found?.isCurrent()).toBe(false);
  expect(await readGeminiDecisionCatalog(key)).toBeUndefined();
  await loadApiKeyCatalogOptions(gemini, {
    storeFor,
    transport: list,
    explicitRefreshProvider: gemini.id,
  });
  activeEpoch = 'b'.repeat(64);
  const newKey = await store().consentCredential();
  if (!newKey) throw new Error('Synthetic key unavailable');
  expect(await readGeminiDecisionCatalog(key)).toBeUndefined();
  expect(await readGeminiDecisionCatalog(newKey)).toBeUndefined();
});

test('retains both exact Decision versions across complete pages without routing them as text', async () => {
  activeEpoch = 'c'.repeat(64);
  const key = await store().consentCredential();
  if (!key) throw new Error('Missing synthetic credential');
  const list = jest
    .fn()
    .mockResolvedValueOnce({
      status: 200,
      json: {
        models: models('gemini-decision-1', 'gemini-decision-3'),
        nextPageToken: 'synthetic-page-two',
      },
    })
    .mockResolvedValueOnce({ status: 200, json: { models: models(id) } });
  const result = await loadApiKeyCatalogOptions(gemini, {
    storeFor,
    transport: list,
    explicitRefreshProvider: gemini.id,
  });
  expect(
    result.options.some(
      option => option.modelId === id || option.modelId === 'gemini-decision-1',
    ),
  ).toBe(false);
  expect(list).toHaveBeenCalledTimes(2);
  expect(
    (await readGeminiDecisionCatalogRows(key))?.rows.map(row => row.id),
  ).toEqual(['gemini-decision-1', id]);
  const one = await readGeminiDecisionCatalog(key, 'gemini-decision-1');
  expect(one?.row.id).toBe('gemini-decision-1');
  list.mockResolvedValueOnce({ status: 200, json: { models: models(id) } });
  await loadApiKeyCatalogOptions(gemini, {
    storeFor,
    transport: list,
    explicitRefreshProvider: gemini.id,
  });
  expect(one?.isCurrent()).toBe(false);
  expect(
    await readGeminiDecisionCatalog(key, 'gemini-decision-1'),
  ).toBeUndefined();
  expect((await readGeminiDecisionCatalog(key, id))?.row.id).toBe(id);
});

test.each([
  { kind: 'invalid-key', denial: invalidKey },
  { kind: 'permission', denial: noPermission },
])('revokes Decisions on $kind after page one', async ({ kind, denial }) => {
  activeEpoch = 'd'.repeat(64);
  const key = (await store().consentCredential())!;
  await refresh(async () => validCatalog());
  const prior = await readGeminiDecisionCatalog(key);
  expect(prior?.isCurrent()).toBe(true);
  const paged = jest
    .fn()
    .mockResolvedValueOnce({
      status: 200,
      json: { models: models(id), nextPageToken: 'synthetic-next' },
    })
    .mockResolvedValueOnce(denial);
  expect(await refresh(paged)).toEqual({
    state: { status: 'failed', kind },
    options: [],
  });
  expect(paged).toHaveBeenCalledTimes(2);
  expect(prior?.isCurrent()).toBe(false);
  expect(await readGeminiDecisionCatalog(key)).toBeUndefined();
  expect((await readGeminiDecisionCatalogRows(key))?.rows).toEqual([]);
});

test('an older successful refresh cannot restore Decisions after the newer invalid-key result', async () => {
  activeEpoch = 'e'.repeat(64);
  const key = (await store().consentCredential())!;
  await refresh(async () => validCatalog());
  const older = await deferredRefresh();
  expect((await refresh(async () => invalidKey)).state).toEqual({
    status: 'failed',
    kind: 'invalid-key',
  });
  older.complete(validCatalog());
  expect((await older.pending).state).toEqual({
    status: 'failed',
    kind: 'cancelled',
  });
  expect(await readGeminiDecisionCatalog(key)).toBeUndefined();
});

test('an older denial cannot withdraw the newer eligible Decisions catalog', async () => {
  activeEpoch = 'f'.repeat(64);
  const key = (await store().consentCredential())!;
  const older = await deferredRefresh();
  await refresh(async () => validCatalog('gemini-decision-1'));
  const newest = await readGeminiDecisionCatalog(key, 'gemini-decision-1');
  expect(newest?.isCurrent()).toBe(true);
  older.complete(noPermission);
  expect((await older.pending).state).toEqual({
    status: 'failed',
    kind: 'cancelled',
  });
  expect(newest?.isCurrent()).toBe(true);
  expect(
    (await readGeminiDecisionCatalogRows(key))?.rows.map(row => row.id),
  ).toEqual(['gemini-decision-1']);
});
