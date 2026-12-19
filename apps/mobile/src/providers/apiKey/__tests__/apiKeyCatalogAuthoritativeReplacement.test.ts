import { mockKeychain } from '../testSupport/mockApiKeychain';
import { apiKeyCredentialStore } from '../apiKeyCredentialStore';
import { apiKeyProviderDescriptor } from '../apiKeyProviderRegistry';
import { readGeminiDecisionCatalog } from '../closedDecisions/decisionCatalog';
import {
  apiKeyCatalogOptionCurrent,
  loadApiKeyCatalogOptions,
} from '../apiKeySelectionOptions';
import type { ApiHttpResponse, ApiHttpTransport } from '../apiKeyProviderTypes';
import {
  syntheticAnthropicModel,
  syntheticApiHttp,
} from '../testSupport/syntheticApiHttp';

const vendors = [
  { name: 'Anthropic', provider: 'anthropic-api', id: 'claude-current' },
  { name: 'Gemini', provider: 'gemini-api', id: 'gemini-4-carbon' },
] as const;
type Vendor = (typeof vendors)[number];
const decision = 'gemini-decision-2';
function page(
  vendor: Vendor,
  entries: unknown[],
  more = false,
): ApiHttpResponse {
  return vendor.name === 'Anthropic'
    ? {
        status: 200,
        json: {
          data: entries,
          has_more: more,
          ...(more ? { last_id: vendor.id } : {}),
        },
      }
    : {
        status: 200,
        json: { models: entries, ...(more ? { nextPageToken: 'more' } : {}) },
      };
}

function emptyForThisPurpose(vendor: Vendor) {
  return vendor.name === 'Anthropic'
    ? {
        status: 200,
        json: {
          data: [
            syntheticAnthropicModel('claude-prior', {
              lifecycle: 'deprecated',
            }),
          ],
          has_more: true,
          last_id: 'claude-prior',
        },
      }
    : page(
        vendor,
        [
          {
            name: 'models/gemini-embedding-2',
            supportedGenerationMethods: ['embedContent'],
          },
        ],
        true,
      );
}

function positive(vendor: Vendor) {
  return vendor.name === 'Anthropic'
    ? [
        syntheticAnthropicModel(vendor.id, {
          capabilities: {
            image_input: { supported: true },
            structured_outputs: { supported: true },
          },
        }),
      ]
    : [
        {
          name: 'models/' + vendor.id,
          supportedGenerationMethods: ['generateContent'],
        },
        // A Decision can be a valid returned model without GenerateContent.
        { name: 'models/' + decision },
      ];
}

async function connect(vendor: Vendor) {
  const descriptor = apiKeyProviderDescriptor(vendor.provider)!;
  const account = apiKeyCredentialStore(descriptor);
  mockKeychain.items.clear();
  await account.removeKey();
  await account.saveKey('synthetic-account');
  const refresh = (transport: ApiHttpTransport, signal?: AbortSignal) =>
    loadApiKeyCatalogOptions(descriptor, {
      explicitRefreshProvider: descriptor.id,
      transport,
      signal,
    });
  const initial = syntheticApiHttp(page(vendor, positive(vendor)));
  const seed = await refresh(initial.transport);
  const choice = seed.options[0]!;
  expect(choice.modelId).toBe(vendor.id);
  expect(apiKeyCatalogOptionCurrent(choice)).toBe(true);
  const accountCache = descriptor.keychainService + '.model-catalog.v1';
  const durable = mockKeychain.items.get(accountCache);
  expect(durable).toBeDefined();
  const credential = (await account.consentCredential())!;
  return {
    refresh,
    choice,
    accountCache,
    durable,
    existingDecision:
      vendor.name === 'Gemini'
        ? await readGeminiDecisionCatalog(credential)
        : undefined,
    async currentRows() {
      const network = syntheticApiHttp();
      const current = await loadApiKeyCatalogOptions(descriptor, {
        transport: network.transport,
      });
      expect(network.requests).toHaveLength(0);
      return current.options.map(option => option.modelId);
    },
  };
}

const failures = [
  'partial-first',
  'partial-final',
  'null-first',
  'malformed-final',
  'wrong-envelope',
  'wrong-last',
  'wrong-first',
  'range-header',
  'unresolved-link',
] as const;
const scenarios = vendors.flatMap(vendor =>
  failures
    .filter(
      failure =>
        vendor.name === 'Anthropic' ||
        (failure !== 'wrong-last' && failure !== 'wrong-first'),
    )
    .map(failure => ({ vendor, name: vendor.name, failure })),
);

test.each(scenarios)(
  '$name retains authorized readiness and cache on $failure',
  async ({ vendor, failure }) => {
    const connected = await connect(vendor);
    const goodFirst = page(vendor, positive(vendor), true);
    const unknownRow =
      vendor.name === 'Anthropic'
        ? syntheticAnthropicModel(vendor.id, {
            capabilities: { image_input: { supported: 'invalid' } },
          })
        : { name: 'models/' + vendor.id, supportedGenerationMethods: 42 };
    const boundaries = {
      status: 200,
      json: {
        data: [syntheticAnthropicModel('claude-other')],
        has_more: true,
        last_id: failure === 'wrong-last' ? 'not-on-this-page' : 'claude-other',
        first_id:
          failure === 'wrong-first' ? 'not-on-this-page' : 'claude-other',
      },
    };
    const signals = {
      ...page(vendor, []),
      catalogPageSignals: {
        contentRange: failure === 'range-header',
        linkNext: failure === 'unresolved-link',
      },
    };
    const brokenPage =
      failure === 'partial-first' || failure === 'partial-final'
        ? { ...page(vendor, []), status: 206 }
        : failure === 'null-first'
          ? page(vendor, [null])
          : failure === 'wrong-envelope'
            ? { status: 200, json: { error: 'not a model list' } }
            : failure === 'wrong-last' || failure === 'wrong-first'
              ? boundaries
              : failure === 'range-header' || failure === 'unresolved-link'
                ? signals
                : page(vendor, [unknownRow]);
    const rolled = failure === 'partial-final' || failure === 'malformed-final';
    const wire = syntheticApiHttp(
      ...(rolled ? [goodFirst, brokenPage] : [brokenPage, page(vendor, [])]),
    );
    const result = await connected.refresh(wire.transport);
    expect(result.state).toEqual({ status: 'failed', kind: 'malformed' });
    expect(result.options.map(option => option.modelId)).toEqual([vendor.id]);
    expect(apiKeyCatalogOptionCurrent(connected.choice)).toBe(true);
    expect(mockKeychain.items.get(connected.accountCache)).toEqual(
      connected.durable,
    );
    expect(await connected.currentRows()).toEqual([vendor.id]);
    if (vendor.name === 'Gemini')
      expect(connected.existingDecision?.isCurrent()).toBe(true);
    expect(wire.requests).toHaveLength(rolled ? 2 : 1);
  },
);
test.each(vendors)(
  '$name awaits the complete page chain and ignores an aborted terminal reply',
  async vendor => {
    const connected = await connect(vendor);
    const controller = new AbortController();
    const reached = Promise.withResolvers<void>();
    const terminal = Promise.withResolvers<ApiHttpResponse>();
    let sent = 0;
    const pending = connected.refresh(async () => {
      if (++sent === 1) return emptyForThisPurpose(vendor);
      reached.resolve();
      return terminal.promise;
    }, controller.signal);
    await reached.promise;
    expect(mockKeychain.items.get(connected.accountCache)).toEqual(
      connected.durable,
    );
    expect(apiKeyCatalogOptionCurrent(connected.choice)).toBe(true);
    expect(await connected.currentRows()).toEqual([vendor.id]);
    controller.abort();
    terminal.resolve(page(vendor, []));
    expect((await pending).state).toEqual({
      status: 'failed',
      kind: 'cancelled',
    });
    expect(mockKeychain.items.get(connected.accountCache)).toEqual(
      connected.durable,
    );
    expect(apiKeyCatalogOptionCurrent(connected.choice)).toBe(true);
    expect(await connected.currentRows()).toEqual([vendor.id]);
    if (vendor.name === 'Gemini')
      expect(connected.existingDecision?.isCurrent()).toBe(true);
    const complete = syntheticApiHttp(
      emptyForThisPurpose(vendor),
      page(vendor, []),
    );
    expect((await connected.refresh(complete.transport)).state).toEqual({
      status: 'ready',
    });
    expect(apiKeyCatalogOptionCurrent(connected.choice)).toBe(false);
    expect(await connected.currentRows()).toEqual([]);
    if (vendor.name === 'Gemini')
      expect(connected.existingDecision?.isCurrent()).toBe(false);
  },
);
