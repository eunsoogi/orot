import { apiKeyProviderDescriptor } from '../../apiKeyProviderRegistry';
import { loadApiKeyCatalogOptions } from '../../apiKeySelectionOptions';
import type { ApiKeyCredentialStore } from '../../apiKeyCredentialStore';
import {
  readGeminiDecisionCatalog,
  readGeminiDecisionCatalogRows,
} from '../decisionCatalog';

jest.mock(
  'react-native-keychain',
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
  const models = (...ids: string[]) =>
    ids.map(model => ({
      name: 'models/' + model,
      supportedGenerationMethods: ['generateContent'],
    }));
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
