import { mockKeychain } from '../testSupport/mockApiKeychain';
import { apiKeyProviderDescriptor } from '../apiKeyProviderRegistry';
import { apiKeyCredentialStore } from '../apiKeyCredentialStore';
import {
  loadApiKeyCatalogOptions,
  loadSavedApiKeyOption,
} from '../apiKeySelectionOptions';
import { geminiDecisionModelSupported } from '../geminiPhotoModelCapabilities';
import { syntheticApiHttp } from '../testSupport/syntheticApiHttp';
import type { ProviderSelectionStore } from '../../selection/types';

jest.mock('../geminiCatalogEvidence.generated.json', () => ({
  models: [
    {
      id: 'fictional-active-001',
      lifecycle: 'active',
      conversation: true,
      structuredImage: true,
    },
    {
      id: 'fictional-deprecated',
      lifecycle: 'deprecated',
      conversation: true,
      structuredImage: true,
    },
    {
      id: 'fictional-retired',
      lifecycle: 'retired',
      conversation: true,
      structuredImage: true,
    },
  ],
  decisions: [
    {
      id: 'gemini-decision-1',
      lifecycle: 'deprecated',
      text: true,
      image: false,
    },
    { id: 'gemini-decision-2', lifecycle: 'active', text: true, image: true },
  ],
}));

const google = apiKeyProviderDescriptor('gemini-api')!;
const owner = apiKeyCredentialStore(google);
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

test('reopen uses refreshed same-account membership, but never turns a deprecated or retired row into a new selection', async () => {
  await owner.saveKey('synthetic-key-a');
  const http = syntheticApiHttp({
    status: 200,
    json: {
      models: [
        'fictional-active-001',
        'fictional-deprecated',
        'fictional-retired',
        'unverified',
      ].map(row),
    },
  });
  const get = async (modelId: string) =>
    loadSavedApiKeyOption(
      google,
      { providerId: google.id, modelId },
      savedStore,
    );
  const refreshed = await loadApiKeyCatalogOptions(google, {
    explicitRefreshProvider: google.id,
    transport: http.transport,
  });
  expect(refreshed.options.map(model => model.modelId)).toEqual([
    'fictional-active-001',
  ]);
  expect(
    (await loadApiKeyCatalogOptions(google)).options.map(
      model => model.modelId,
    ),
  ).toEqual(['fictional-active-001']);
  const historicallyChosen = await get('fictional-deprecated');
  expect(historicallyChosen).toMatchObject({ modelId: 'fictional-deprecated' });
  expect(historicallyChosen?.provider.capabilities.inputTypes).toEqual([
    'text',
  ]);
  expect(await get('fictional-retired')).toBeUndefined();
  expect(await get('unverified')).toBeUndefined();
  expect(http.requests).toHaveLength(1);
  expect(http.requests[0]?.method).toBe('GET');
  await owner.saveKey('synthetic-key-b');
  expect(await get('fictional-deprecated')).toBeUndefined();
  expect((await loadApiKeyCatalogOptions(google)).options).toEqual([]);
  expect(http.requests).toHaveLength(1);
});

test('Decisions capability and lifecycle are confirmed independently for calendar text and photo input', () => {
  expect(
    geminiDecisionModelSupported('gemini-decision-1', 'text', 'adoption'),
  ).toBe(false);
  expect(
    geminiDecisionModelSupported('gemini-decision-1', 'text', 'saved'),
  ).toBe(true);
  expect(
    geminiDecisionModelSupported('gemini-decision-1', 'image', 'saved'),
  ).toBe(false);
  expect(
    geminiDecisionModelSupported('gemini-decision-2', 'image', 'adoption'),
  ).toBe(true);
  expect(
    geminiDecisionModelSupported('fictional-active-001', 'text', 'saved'),
  ).toBe(false);
});
