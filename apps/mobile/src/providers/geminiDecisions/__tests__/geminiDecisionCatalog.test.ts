import { apiKeyProviderDescriptor } from '../../apiKey/apiKeyProviderRegistry';
import { loadApiKeyCatalogOptions } from '../../apiKey/apiKeySelectionOptions';
import type { ApiKeyCredentialStore } from '../../apiKey/apiKeyCredentialStore';
import { readGeminiDecisionCatalog } from '../geminiDecisionCatalog';

jest.mock(
  'react-native-keychain',
  () =>
    require('../../../../test-support/keychainMock').syntheticKeychain().module,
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
  expect(list).toHaveBeenCalledTimes(1);
  const read = await loadApiKeyCatalogOptions(gemini, {
    storeFor,
    transport: list,
    explicitRefreshProvider: gemini.id,
  });
  expect(list).toHaveBeenCalledTimes(2);
  expect(read.options).toHaveLength(0); // Decisions is never claimed to be GenerateContent.
  const found = await readGeminiDecisionCatalog(key);
  expect(found?.row).toEqual({ id, displayName: 'Returned Decision label' });
  expect(list).toHaveBeenCalledTimes(2); // Revisit did not issue a request.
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
