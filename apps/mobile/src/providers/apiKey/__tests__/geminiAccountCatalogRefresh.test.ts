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
import { readGeminiDecisionCatalog } from '../closedDecisions/decisionCatalog';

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

const positive = ['countTokens', 'generateContent'];
const negative = ['countTokens'];
const decision = 'gemini-decision-2';

test.each([
  { order: 'same page', pages: [[positive, negative]], present: false },
  { order: 'positive first', pages: [[positive], [negative]], present: false },
  { order: 'negative first', pages: [[negative], [positive]], present: false },
  {
    order: 'one missing flag',
    pages: [[undefined], [positive]],
    present: false,
  },
  {
    order: 'same supported purpose',
    pages: [[positive], [['generateContent']]],
    present: true,
  },
])(
  'adopts only a consistent complete catalog: $order',
  async ({ pages, present }) => {
    await owner.saveKey('synthetic-key-a');
    const seeded = syntheticApiHttp({
      status: 200,
      json: { models: [row(active), row(preview), row(decision)] },
    });
    await loadApiKeyCatalogOptions(google, {
      explicitRefreshProvider: google.id,
      transport: seeded.transport,
    });
    const credential = (await owner.consentCredential())!;
    expect((await readGeminiDecisionCatalog(credential))?.row.id).toBe(
      decision,
    );

    const http = syntheticApiHttp(
      ...pages.map((page, i) => ({
        status: 200,
        json: {
          models: [
            row(preview),
            { ...row(decision), supportedGenerationMethods: ['countTokens'] },
            ...page.map(methods => ({
              ...row(active),
              supportedGenerationMethods: methods,
            })),
          ],
          ...(i + 1 < pages.length ? { nextPageToken: 'continued' } : {}),
        },
      })),
    );
    const current = await loadApiKeyCatalogOptions(google, {
      explicitRefreshProvider: google.id,
      transport: http.transport,
    });
    expect(current.state).toEqual({ status: 'ready' });
    const expected = present ? [preview, active] : [preview];
    expect(current.options.map(option => option.modelId)).toEqual(expected);
    expect(
      (
        await loadApiKeyCatalogOptions(google, { transport: http.transport })
      ).options.map(option => option.modelId),
    ).toEqual(expected);
    const saved = await loadSavedApiKeyOption(
      google,
      { providerId: google.id, modelId: active },
      savedStore,
    );
    if (present) expect(saved?.modelId).toBe(active);
    else expect(saved).toBeUndefined();
    expect((await readGeminiDecisionCatalog(credential))?.row.id).toBe(
      decision,
    );
    expect(http.requests).toHaveLength(pages.length);
  },
);

test.each([
  { order: 'camel only', fields: { nextPageToken: 'cursor' }, accepted: true },
  {
    order: 'snake only',
    fields: { next_page_token: 'cursor' },
    accepted: true,
  },
  {
    order: 'matching spellings',
    fields: { nextPageToken: 'cursor', next_page_token: 'cursor' },
    accepted: true,
  },
  {
    order: 'conflicting spellings',
    fields: { nextPageToken: 'other', next_page_token: 'cursor' },
    accepted: false,
  },
  {
    order: 'conflicting terminal and continuation',
    fields: { nextPageToken: '', next_page_token: 'cursor' },
    accepted: false,
  },
  {
    order: 'invalid alias',
    fields: { nextPageToken: 'cursor', next_page_token: 42 },
    accepted: false,
  },
  {
    order: 'conflicting methods',
    fields: { nextPageToken: 'cursor' },
    accepted: false,
  },
])(
  'uses only unambiguous Gemini page tokens: $order',
  async ({ order, fields, accepted }) => {
    await owner.saveKey('synthetic-key-a');
    const refresh = (http: ReturnType<typeof syntheticApiHttp>) =>
      loadApiKeyCatalogOptions(google, {
        explicitRefreshProvider: google.id,
        transport: http.transport,
      });
    const initial = await refresh(
      syntheticApiHttp({ status: 200, json: { models: [row(active)] } }),
    );
    expect(initial.options[0]?.modelId).toBe(active);
    const http = syntheticApiHttp(
      {
        status: 200,
        json: {
          models: [
            {
              name: 'models/' + preview,
              supported_generation_methods: ['generateContent'],
              ...(order === 'conflicting methods'
                ? { supportedGenerationMethods: ['countTokens'] }
                : {}),
            },
          ],
          ...fields,
        },
      },
      { status: 200, json: { models: [row(active)] } },
    );
    const result = await refresh(http);
    expect(result.state).toEqual(
      accepted ? { status: 'ready' } : { status: 'failed', kind: 'malformed' },
    );
    expect(result.options.map(value => value.modelId)).toEqual(
      accepted ? [preview, active] : [active],
    );
    expect(http.requests).toHaveLength(accepted ? 2 : 1);
    if (accepted) expect(http.requests[1]?.url).toContain('pageToken=cursor');
    else expect(googleCatalogOptionCurrent(initial.options[0]!)).toBe(true);
  },
);
