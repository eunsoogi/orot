import '../../../test-support/mocks/typedDeviceKeychain';
import {
  getGenericPassword,
  setGenericPassword,
  STORAGE_TYPE,
} from 'react-native-keychain';
import { createVoiceSettingsStore } from '../createVoiceSettingsStore';

const service = 'synthetic-voice-settings';
const reopen = () =>
  createVoiceSettingsStore({
    service,
    beginSettingsMutation: () => () => {},
    beginCredentialMutation: () => () => {},
  });

const items = new Map<string, { username: string; password: string }>();
const auth = (credentialEpoch: string, apiKey: string) =>
  items.set(service, {
    username: 'voice-settings',
    password: JSON.stringify({
      mode: 'local',
      model: 'apple-system-speech',
      apiKey,
      credentialEpoch,
    }),
  });

const failed = () => ({
  url: 'https://api.openai.com/v1/models',
  ok: false,
  status: 401,
});
const success = () => ({
  url: 'https://api.openai.com/v1/models',
  ok: true,
  status: 200,
  json: async () => ({
    data: ['gpt-live-1.1', 'gpt-6-sol', 'other'].map(id => ({ id })),
  }),
});
beforeEach(() => {
  items.clear();
  jest.mocked(getGenericPassword).mockImplementation(async options => {
    const item = items.get(options?.service ?? '');
    return item
      ? {
          service: options?.service ?? '',
          storage: STORAGE_TYPE.AES_GCM_NO_AUTH,
          ...item,
        }
      : false;
  });
  jest
    .mocked(setGenericPassword)
    .mockImplementation(async (username, password, options) => {
      const id = options?.service ?? '';
      items.set(id, { username, password });
      return { service: id, storage: STORAGE_TYPE.AES_GCM_NO_AUTH };
    });
});
afterEach(() => jest.restoreAllMocks());

test('retains only recognized display rows across a new store and a failed refresh, not across a new credential', async () => {
  const epoch = 'a'.repeat(64);
  auth(epoch, 'synthetic-original-key');
  const request = jest
    .spyOn(globalThis, 'fetch')
    .mockResolvedValueOnce(success() as Response);
  await reopen().refreshDisplayModels(new AbortController().signal);
  const cold = reopen();
  expect(await cold.loadDisplayModelCatalog(0)).toEqual([
    'gpt-live-1.1',
    'gpt-6-sol',
  ]);
  expect(request).toHaveBeenCalledTimes(1);

  const cache = [...items].filter(([id]) => id !== service);
  expect(cache).toHaveLength(1);
  expect(cache[0]?.[1].password).not.toContain('synthetic-original-key');
  expect(cache[0]?.[1].password).not.toContain('other');

  request.mockResolvedValueOnce(failed() as Response);
  await expect(
    cold.refreshDisplayModels(new AbortController().signal),
  ).rejects.toThrow('access');
  expect(await reopen().loadDisplayModelCatalog(0)).toEqual([
    'gpt-live-1.1',
    'gpt-6-sol',
  ]);
  auth('b'.repeat(64), 'synthetic-replacement-key');
  expect(await reopen().loadDisplayModelCatalog(0)).toEqual([]);
  expect(request).toHaveBeenCalledTimes(2);
});

test('does not read back a held cache result under a replaced credential with the same numerical revision', async () => {
  auth('a'.repeat(64), 'synthetic-original-key');
  const request = jest
    .spyOn(globalThis, 'fetch')
    .mockResolvedValueOnce(success() as Response);
  await reopen().refreshDisplayModels(new AbortController().signal);
  const actual = jest.mocked(getGenericPassword).getMockImplementation()!;
  let release = () => {};
  let reached = () => {};
  const barrier = new Promise<void>(resolve => {
    release = resolve;
  });
  const called = new Promise<void>(resolve => {
    reached = resolve;
  });
  jest.mocked(getGenericPassword).mockImplementation(async options => {
    const old = await actual(options);
    if (options?.service?.includes('model-catalog-display')) {
      reached();
      await barrier;
    }
    return old;
  });
  const pending = reopen().loadDisplayModelCatalog(0);
  await called;
  auth('b'.repeat(64), 'synthetic-replacement-key');
  release();
  expect(await pending).toEqual([]);
  expect(request).toHaveBeenCalledTimes(1);
});

test('shared account discovery does not publish the Voice tab’s display cache', async () => {
  auth('a'.repeat(64), 'synthetic-original-key');
  jest.spyOn(globalThis, 'fetch').mockResolvedValueOnce(success() as Response);
  const current = reopen();
  await current.discoverModels(new AbortController().signal);
  expect(await current.loadDisplayModelCatalog(0)).toEqual([]);
  expect(items.size).toBe(1);
});

test('Menu refresh preserves the larger provider list in exact order, cached only for the same account', async () => {
  const optionsA = [
    'z-future-provider-model',
    'ft:menu-workspace:model:snapshot',
    ...Array.from({ length: 96 }, (_, index) => `f-${index}-${'x'.repeat(50)}`),
    'a-final-provider-model',
  ];
  const listed = (ids: readonly unknown[]) =>
    ({
      ...success(),
      json: async () => ({
        data: ids.map(id => ({
          id,
          shutdown_date: id === optionsA[0] ? '2099-01-14' : null,
        })),
      }),
    }) as Response;
  const request = jest.spyOn(globalThis, 'fetch');
  const refresh = (store = reopen()) =>
    store.refreshMenuResponsesCatalog(new AbortController().signal, () => true);
  await expect(refresh()).rejects.toThrow();
  expect(request).not.toHaveBeenCalled();
  expect(await reopen().loadMenuResponsesCatalog(0)).toEqual([]);

  auth('a'.repeat(64), 'synthetic-account-a');
  request.mockResolvedValueOnce(
    listed([...optionsA, optionsA[0], 'bad id', 7]),
  );
  await refresh();
  const reopened = reopen();
  const proof = await reopened.loadMenuResponsesCatalogProof(0);
  expect(proof?.ids).toEqual(optionsA);
  expect(proof?.shutdownDate?.(optionsA[0]!)).toBe('2099-01-14');
  expect(await reopened.loadDisplayModelCatalog(0)).toEqual([]);
  const persisted = items.get(
    service + '.meal-menu-model-catalog.v1',
  )!.password;
  expect(persisted.length).toBeGreaterThan(4096);
  expect(persisted).not.toContain('synthetic-account-a');

  request.mockRejectedValueOnce(new Error('temporary unavailable'));
  await expect(refresh(reopened)).rejects.toThrow('network');
  expect(await reopen().loadMenuResponsesCatalog(0)).toEqual(optionsA);

  auth('b'.repeat(64), 'synthetic-account-b');
  expect(await reopen().loadMenuResponsesCatalog(0)).toEqual([]);
  request.mockResolvedValueOnce(listed(['future-account-b', 'a-second']));
  await refresh();
  expect(await reopen().loadMenuResponsesCatalog(0)).toEqual([
    'future-account-b',
    'a-second',
  ]);
  expect(request.mock.calls.map(([, init]) => init?.headers)).toEqual([
    { Authorization: 'Bearer synthetic-account-a' },
    { Authorization: 'Bearer synthetic-account-a' },
    { Authorization: 'Bearer synthetic-account-b' },
  ]);
});

test('Menu keeps a fresh list in process if secure cache storage fails, not after reopen or account change', async () => {
  auth('a'.repeat(64), 'synthetic-account-a');
  const lookup = jest.spyOn(globalThis, 'fetch');
  const listed = (...ids: string[]) =>
    ({
      ...success(),
      json: async () => ({ data: ids.map(id => ({ id })) }),
    }) as Response;
  const signal = new AbortController().signal;
  const current = () => true;
  const store = reopen();
  lookup.mockResolvedValueOnce(listed('previous-model'));
  await store.refreshMenuResponsesCatalog(signal, current);
  jest
    .mocked(setGenericPassword)
    .mockRejectedValueOnce(new Error('cache unavailable'));
  lookup.mockResolvedValueOnce(listed('new-model', 'other-new-model'));
  await store.refreshMenuResponsesCatalog(signal, current);
  expect(await store.loadMenuResponsesCatalog(0)).toEqual([
    'new-model',
    'other-new-model',
  ]);
  expect(await reopen().loadMenuResponsesCatalog(0)).toEqual([
    'previous-model',
  ]);
  expect(await store.loadDisplayModelCatalog(0)).toEqual([]);

  lookup.mockRejectedValueOnce(new Error('failed refresh'));
  await expect(
    store.refreshMenuResponsesCatalog(signal, current),
  ).rejects.toThrow('network');
  expect(await store.loadMenuResponsesCatalog(0)).toEqual([
    'new-model',
    'other-new-model',
  ]);

  auth('b'.repeat(64), 'synthetic-account-b');
  expect(await store.loadMenuResponsesCatalog(0)).toEqual([]);
  lookup.mockResolvedValueOnce(listed('account-b-model'));
  await store.refreshMenuResponsesCatalog(signal, current);
  expect(await reopen().loadMenuResponsesCatalog(0)).toEqual([
    'account-b-model',
  ]);
  lookup.mockResolvedValueOnce(listed());
  await store.refreshMenuResponsesCatalog(signal, current);
  expect(await store.loadMenuResponsesCatalog(0)).toEqual([]);
  expect(await reopen().loadMenuResponsesCatalog(0)).toEqual([]);
  const large = Array.from(
    { length: 350 },
    (_, i) => `${i}-${'x'.repeat(190)}`,
  );
  lookup.mockResolvedValueOnce(listed(...large));
  await store.refreshMenuResponsesCatalog(signal, current);
  expect(await store.loadMenuResponsesCatalog(0)).toEqual(large);
  expect(await reopen().loadMenuResponsesCatalog(0)).toEqual([]);
});
