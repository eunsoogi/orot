import { externalReportOutputRequest } from '@orot/model-runtime';
import { getGenericPassword } from 'react-native-keychain';
import { resolveSettingsConsentTarget } from '../../../agent/execution/settingsConsentOwner';
import { settingsConsentAuthority } from '../../../storage/settingsConsentAuthority';
import { resolveSelectedAiProvider } from '../../selection/resolveSelectedAiProvider';
import { providerSelectionStore } from '../../selection/keychainSelectionStore';
import { apiKeyCredentialStore } from '../apiKeyCredentialStore';
import { apiKeyProviderDescriptor } from '../apiKeyProviderRegistry';
import { loadApiKeyCatalogOptions } from '../apiKeySelectionOptions';
import { loadReportApiKeyOption } from '../reportApiKeySelection';
import type { ApiHttpResponse, ApiHttpTransport } from '../apiKeyProviderTypes';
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
const selected = { providerId: vendor.id, modelId: 'claude-synthetic-alias' };
const other = { ...selected, modelId: 'claude-synthetic-other' };
const canonical = 'claude-synthetic-current-version';
const details = {
  status: 200,
  json: syntheticAnthropicModel(canonical, {
    max_input_tokens: 81_234,
    max_tokens: 12_345,
  }),
};
const exactDetails = {
  ...details,
  json: { ...details.json, id: selected.modelId },
};
const textReply = {
  status: 200,
  json: {
    type: 'message',
    stop_reason: 'end_turn',
    content: [{ type: 'text', text: 'Synthetic report body.' }],
  },
};
const endpoint = 'https://api.anthropic.com/v1/models/' + selected.modelId;

beforeEach(async () => {
  await credentials.saveKey(syntheticAnthropicKey);
  await providerSelectionStore.save(selected);
});

afterEach(async () => providerSelectionStore.clear());

function resolve(transport: ApiHttpTransport, signal?: AbortSignal) {
  return resolveSelectedAiProvider(
    {
      loadReportApiKeyOption: (descriptor, choice, options) =>
        loadReportApiKeyOption(descriptor, choice, { ...options, transport }),
    },
    undefined,
    { kind: 'report', signal },
  );
}

test('cold selected alias resolves once, preserves outbound identity, and only known granted settings may send', async () => {
  await settingsConsentAuthority('conversation').activate();
  const http = syntheticApiHttp(details, textReply);
  const cacheKey = { service: vendor.keychainService + '.model-catalog.v1' };
  const previousInventory = await getGenericPassword(cacheKey);
  await expect(
    resolveSelectedAiProvider(undefined, undefined, 'conversation-text'),
  ).resolves.toEqual({ status: 'unavailable' });
  const ready = await resolve(http.transport);
  if (ready.status !== 'ready')
    throw new Error('Expected selected report model');
  expect(ready.selection).toEqual(selected);
  expect(ready.option.contextWindowTokens).toBe(81_234);
  expect(ready.provider.reportOutputMaximum?.(canonical)).toBeNull();
  expect(ready.provider.reportOutputMaximum?.(selected.modelId)).toBe(12_345);
  expect(http.requests.map(r => [r.method, r.url, r.body])).toEqual([
    ['GET', endpoint, undefined],
  ]);
  expect(await getGenericPassword(cacheKey)).toEqual(previousInventory);
  expect(await providerSelectionStore.load()).toEqual(selected);
  await expect(
    resolveSelectedAiProvider(undefined, undefined, 'conversation-text'),
  ).resolves.toEqual({ status: 'unavailable' });

  const target = {
    ...selected,
    recipient: vendor.recipient,
    signal: new AbortController().signal,
  };
  const proof = await resolveSettingsConsentTarget(
    'conversation',
    'model',
    target,
    'visit_questions',
  );
  expect(proof?.identity.modelId).toBe(selected.modelId);
  expect(proof?.isCurrent()).toBe(true);
  await expect(
    resolveSettingsConsentTarget(
      'conversation',
      'model',
      { ...target, modelId: other.modelId },
      'visit_questions',
    ),
  ).resolves.toBeNull();
  await expect(
    resolveSettingsConsentTarget(
      'conversation',
      'model',
      { ...target, recipient: 'Synthetic wrong recipient' },
      'visit_questions',
    ),
  ).resolves.toBeNull();
  // The proof above establishes only the selected account. Existing app
  // workflow tests independently exercise actual consent before dispatch.
  const request = externalReportOutputRequest(ready.provider, ready.modelId, {
    messages: [
      { role: 'user', content: 'Synthetic payload after approval only.' },
    ],
  });
  if (!('request' in request)) throw new Error('Expected verified metadata');
  await ready.provider.generate(request.request);
  expect(JSON.parse(http.requests[1]!.body!)).toMatchObject({
    model: selected.modelId,
    max_tokens: 12_345,
  });
  expect((await resolve(http.transport)).status).toBe('ready');
  expect(http.requests).toHaveLength(2);
});

test('exact current complete inventory takes zero extra requests and a subsequent full Settings refresh supersedes targeted proof', async () => {
  const list = (...data: readonly unknown[]) => ({
    status: 200,
    json: { data, has_more: false },
  });
  const http = syntheticApiHttp(
    list(syntheticAnthropicModel(other.modelId, { max_tokens: 25_000 })),
    exactDetails,
    list(syntheticAnthropicModel(selected.modelId, { max_tokens: 31_234 })),
  );
  const refresh = () =>
    loadApiKeyCatalogOptions(vendor, {
      explicitRefreshProvider: vendor.id,
      transport: http.transport,
    });
  await refresh();
  const recovered = await resolve(http.transport);
  if (recovered.status !== 'ready') throw new Error('Expected recovered model');
  expect(recovered.provider.reportOutputMaximum?.(selected.modelId)).toBe(
    12_345,
  );
  expect(
    (await loadApiKeyCatalogOptions(vendor)).options.map(x => x.modelId),
  ).toEqual([other.modelId]);
  await refresh();
  expect(recovered.provider.reportOutputMaximum?.(selected.modelId)).toBeNull();
  const next = await resolve(http.transport);
  if (next.status !== 'ready')
    throw new Error('Expected current Settings proof');
  expect(next.provider.reportOutputMaximum?.(selected.modelId)).toBe(31_234);
  expect(http.requests).toHaveLength(3);
});

const failureCases: [ApiHttpResponse | 'offline', string][] = [
  ['offline', 'provider_unavailable'],
  [{ status: 401, json: {} }, 'authentication_required'],
  [{ status: 403, json: {} }, 'credential_unavailable'],
  [{ status: 429, json: {} }, 'rate_limited'],
  [{ status: 404, json: {} }, 'provider_unavailable'],
  [{ ...exactDetails, status: 206 }, 'malformed_response'],
  [
    { ...exactDetails, json: { ...exactDetails.json, max_tokens: 0 } },
    'malformed_response',
  ],
  [
    { ...exactDetails, json: { ...exactDetails.json, max_tokens: '12345' } },
    'malformed_response',
  ],
  [
    { ...exactDetails, json: { ...exactDetails.json, lifecycle: 'retired' } },
    'provider_unavailable',
  ],
];

test.each(failureCases)(
  'metadata %p stops safely as %s and does not poison a retry',
  async (first, code) => {
    const http = syntheticApiHttp(first, exactDetails);
    await expect(resolve(http.transport)).resolves.toMatchObject({
      status: 'unavailable',
      providerErrorCode: code,
    });
    await expect(resolve(http.transport)).resolves.toMatchObject({
      status: 'ready',
    });
    expect(http.requests.map(x => [x.method, x.url, x.body])).toEqual([
      ['GET', endpoint, undefined],
      ['GET', endpoint, undefined],
    ]);
  },
);

test.each(['cancel', 'key', 'selection', 'selection-aba'] as const)(
  'discards late selected metadata after %s and never lends it to the next request',
  async mode => {
    const controller = new AbortController();
    let release!: (response: ApiHttpResponse) => void;
    let started!: () => void;
    const requestStarted = new Promise<void>(done => {
      started = done;
    });
    const held = new Promise<ApiHttpResponse>(done => {
      release = done;
    });
    const pending = resolve(async (request, signal) => {
      expect(request.url).toBe(endpoint);
      expect(request.body).toBeUndefined();
      expect(signal).toBe(controller.signal);
      started();
      return held;
    }, controller.signal);
    await requestStarted;
    if (mode === 'cancel') controller.abort();
    else if (mode === 'key')
      await credentials.saveKey(syntheticAnthropicKey + '-replacement');
    else {
      await providerSelectionStore.save(other);
      if (mode === 'selection-aba') await providerSelectionStore.save(selected);
    }
    release(exactDetails);
    await expect(pending).resolves.toMatchObject({ status: 'unavailable' });
    await providerSelectionStore.save(selected);
    const next = syntheticApiHttp(exactDetails);
    await expect(resolve(next.transport)).resolves.toMatchObject({
      status: 'ready',
    });
    expect(next.requests).toHaveLength(1);
  },
);
