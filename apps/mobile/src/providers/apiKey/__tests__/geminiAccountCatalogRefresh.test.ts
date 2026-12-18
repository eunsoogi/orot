import { mockKeychain } from '../testSupport/mockApiKeychain';
import { apiKeyProviderDescriptor } from '../apiKeyProviderRegistry';
import { apiKeyCredentialStore } from '../apiKeyCredentialStore';
import {
  googleCatalogOptionCurrent,
  loadApiKeyCatalogOptions,
  loadSavedApiKeyOption,
} from '../apiKeySelectionOptions';
import { syntheticApiHttp } from '../testSupport/syntheticApiHttp';
import type { ProviderSelectionStore } from '../../selection/types';

const google = apiKeyProviderDescriptor('gemini-api')!;
const owner = apiKeyCredentialStore(google);
const active = 'gemini-4-carbon';
const preview = 'gemini-3.1-pro-preview';
const incompatible = [
  'gemini-4-argon',
  'gemini-3.8-flash-tts',
  'gemini-3.5-transcribe',
  'gemini-3.1-flash-image',
  'gemini-embedding-2',
  'gemini-decision-2',
];
const savedStore: ProviderSelectionStore = {
  load: async () => null,
  save: async () => undefined,
  clear: async () => undefined,
};
const row = (id: string) => ({
  name: 'models/' + id,
  supportedGenerationMethods: ['generateContent'],
});

beforeEach(async () => {
  mockKeychain.items.clear();
  await owner.removeKey();
});

test('Google shows only exact compatible rows after refresh and reloads the same owner without networking', async () => {
  await owner.saveKey('synthetic-key-a');
  const http = syntheticApiHttp({
    status: 200,
    json: { models: [...incompatible.map(row), row(preview), row(active)] },
  });
  const first = await loadApiKeyCatalogOptions(google, {
    transport: http.transport,
  });
  expect(first.options).toEqual([]);
  expect(http.requests).toHaveLength(0);
  const refreshed = await loadApiKeyCatalogOptions(google, {
    explicitRefreshProvider: google.id,
    transport: http.transport,
  });
  expect(refreshed.options.map(model => model.modelId)).toEqual([
    preview,
    active,
  ]);
  expect(
    await loadSavedApiKeyOption(
      google,
      { providerId: google.id, modelId: active },
      savedStore,
    ),
  ).toMatchObject({ modelId: active });
  expect(
    await loadSavedApiKeyOption(
      google,
      { providerId: google.id, modelId: incompatible[0]! },
      savedStore,
    ),
  ).toBeUndefined();
  expect(googleCatalogOptionCurrent(refreshed.options[0]!)).toBe(true);
  const later = await loadApiKeyCatalogOptions(google, {
    transport: http.transport,
  });
  expect(later.options.map(model => model.modelId)).toEqual([preview, active]);
  expect(http.requests).toHaveLength(1);

  const remove = syntheticApiHttp({
    status: 200,
    json: { models: [row(active)] },
  });
  await loadApiKeyCatalogOptions(google, {
    explicitRefreshProvider: google.id,
    transport: remove.transport,
  });
  expect(googleCatalogOptionCurrent(refreshed.options[0]!)).toBe(false);
  await owner.saveKey('synthetic-key-b');
  expect(
    (await loadApiKeyCatalogOptions(google, { transport: http.transport }))
      .options,
  ).toEqual([]);
  expect(http.requests).toHaveLength(1);
});
