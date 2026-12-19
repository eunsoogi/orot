import { getGenericPassword } from 'react-native-keychain';
import { apiKeyCredentialStore } from '../apiKeyCredentialStore';
import { apiKeyProviderDescriptor } from '../apiKeyProviderRegistry';
import {
  apiKeyCatalogOptionCurrent,
  loadApiKeyCatalogOptions,
  loadSavedApiKeyOption,
} from '../apiKeySelectionOptions';
import { imageInputPort } from '../../imageInputPort';
import {
  syntheticAnthropicKey,
  syntheticAnthropicModel,
  syntheticApiHttp,
} from '../testSupport/syntheticApiHttp';

jest.mock(
  'react-native-keychain',
  () =>
    require('../../../../test-support/keychainMock').syntheticKeychain().module,
);

const vendor = apiKeyProviderDescriptor('anthropic-api')!;
const credentials = apiKeyCredentialStore(vendor);
const savedId = 'claude-synthetic-exact';
const sibling = 'claude-synthetic-text-only';
const selected = { providerId: vendor.id, modelId: savedId };
const settings = {
  load: async () => selected,
  save: jest.fn(),
  clear: jest.fn(),
};
const eligible = syntheticAnthropicModel(savedId, {
  display_name: 'Synthetic eligible model',
  capabilities: {
    image_input: { supported: true },
    structured_outputs: { supported: true },
  },
});
const catalog = (data: readonly unknown[], next?: string) => ({
  status: 200,
  json: { data, has_more: Boolean(next), ...(next ? { last_id: next } : {}) },
});

beforeEach(async () => credentials.saveKey(syntheticAnthropicKey));

function fresh(http: ReturnType<typeof syntheticApiHttp>) {
  return loadApiKeyCatalogOptions(vendor, {
    transport: http.transport,
    explicitRefreshProvider: vendor.id,
  });
}
function reopen(http: ReturnType<typeof syntheticApiHttp>) {
  return loadApiKeyCatalogOptions(vendor, { transport: http.transport });
}
function loadSaved(http: ReturnType<typeof syntheticApiHttp>) {
  return loadSavedApiKeyOption(vendor, selected, settings, {
    transport: http.transport,
  });
}

test('reopens the exact current membership and Menu photo proof without another listing', async () => {
  const http = syntheticApiHttp(
    catalog([eligible], savedId),
    catalog([
      syntheticAnthropicModel(sibling, { lifecycle: 'deprecated' }),
      syntheticAnthropicModel('claude-synthetic-retired', {
        lifecycle: 'retired',
      }),
    ]),
  );
  await expect(loadSaved(http)).resolves.toBeUndefined();
  expect((await reopen(http)).options).toEqual([]);
  const refreshed = await fresh(http);
  expect(refreshed.options.map(value => value.modelId)).toEqual([savedId]);
  const reopened = await reopen(http);
  expect(reopened.options.map(value => value.modelId)).toEqual([savedId]);
  expect(http.requests).toHaveLength(2);
  expect(http.requests[1]?.url).toContain('after_id=' + savedId);
  const menu = reopened.options[0]!;
  expect(imageInputPort(menu.provider, menu.recipient ?? '')?.port.model).toBe(
    savedId,
  );

  const previous = { ...selected, modelId: sibling };
  const ongoing = await loadSavedApiKeyOption(vendor, previous, settings, {
    transport: http.transport,
  });
  expect(ongoing?.modelId).toBe(sibling);
  expect(imageInputPort(ongoing!.provider, vendor.recipient)).toBeUndefined();
  const durable = await getGenericPassword({
    service: vendor.keychainService + '.model-catalog.v1',
  });
  expect(durable && JSON.parse(durable.password).models).toMatchObject([
    { id: savedId, lifecycle: 'active' },
    { id: sibling, lifecycle: 'deprecated' },
  ]);
  expect(
    apiKeyCatalogOptionCurrent({ ...menu, provider: { ...menu.provider } }),
  ).toBe(false);
  const text = await loadSaved(http);
  expect(text?.modelId).toBe(savedId);
  expect(imageInputPort(text!.provider, vendor.recipient)).toBeUndefined();
  expect(http.requests).toHaveLength(2);
  expect(settings.save).not.toHaveBeenCalled();
});

test('retains complete positive rows through offline/cursor errors but not revocation or removal', async () => {
  const http = syntheticApiHttp(
    catalog([eligible]),
    'offline',
    catalog([syntheticAnthropicModel(sibling)], sibling),
    catalog([syntheticAnthropicModel(sibling)], sibling),
    catalog([syntheticAnthropicModel(sibling)]),
    catalog([eligible]),
    { status: 401, json: { error: { type: 'authentication_error' } } },
  );
  const first = (await fresh(http)).options[0]!;
  expect((await fresh(http)).options[0]?.modelId).toBe(savedId);
  const incomplete = await fresh(http);
  expect(incomplete.state).toEqual({ status: 'failed', kind: 'malformed' });
  expect(incomplete.options[0]?.modelId).toBe(savedId);
  expect(apiKeyCatalogOptionCurrent(first)).toBe(true);
  expect((await fresh(http)).options.map(value => value.modelId)).toEqual([
    sibling,
  ]);
  expect(apiKeyCatalogOptionCurrent(first)).toBe(false);
  await expect(loadSaved(http)).resolves.toBeUndefined();
  expect((await fresh(http)).options[0]?.modelId).toBe(savedId);
  expect(await fresh(http)).toEqual({
    state: { status: 'failed', kind: 'invalid-key' },
    options: [],
  });
  await expect(loadSaved(http)).resolves.toBeUndefined();
  expect(http.requests.every(request => request.method === 'GET')).toBe(true);
});

test('does not borrow a receipt across key rotation or accept an earlier conflicting lifecycle row', async () => {
  const http = syntheticApiHttp(
    catalog([eligible]),
    catalog([eligible], savedId),
    catalog([syntheticAnthropicModel(savedId, { lifecycle: 'retired' })]),
  );
  const earlier = (await fresh(http)).options[0]!;
  await credentials.saveKey('synthetic-rotated-anthropic-key');
  expect(apiKeyCatalogOptionCurrent(earlier)).toBe(false);
  await expect(loadSaved(http)).resolves.toBeUndefined();
  expect((await fresh(http)).options).toEqual([]);
  expect(http.requests).toHaveLength(3);
});
