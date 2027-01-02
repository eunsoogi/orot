import {
  liveVoicePreferencesKeychain,
  loadLiveCallSettings,
} from '../liveVoicePreferencesKeychain';
import {
  readOpenAiLiveCatalog,
  readOpenAiLivePairWitness,
} from '../openAiLiveCatalog';
import { voiceSettingsStore } from '../voiceSettingsStore';

jest.mock(
  '../../storage/deviceKeychain',
  () =>
    require('../../../test-support/keychainMock').syntheticKeychain().module,
);
jest.mock('../voiceSettingsStore', () => ({
  voiceSettingsStore: {
    accountStatus: jest.fn(),
    accountRevisionMatches: jest.fn(),
    loadMenuResponsesCatalogProof: jest.fn(),
    loadCommittedVoicePair: jest.fn(),
    legacyVoiceRollbackEpoch: jest.fn(),
    consentAccountEpoch: jest.fn(),
    liveCredentials: jest.fn(),
  },
}));

const voice = 'gpt-live-1.1';
const backend = 'gpt-6-luna';
const owner = 'c'.repeat(64);
const preferences = { schema: 1, language: 'ko', voice: 'noeul' } as const;
const pair = {
  preferences,
  pair: {
    version: 1,
    credentialEpoch: owner,
    speechModel: voice,
    backendModel: backend,
    voiceGeneration: 'e'.repeat(64),
    responsesGeneration: 'f'.repeat(64),
  } as const,
};
let ids: string[];
let valid: boolean;
beforeEach(() => {
  jest.clearAllMocks();
  ids = [
    voice,
    backend,
    'gpt-6-sol',
    'gpt-realtime-2.1',
    'tts-1',
    'gpt-6.2-sol',
  ];
  valid = true;
  jest
    .mocked(voiceSettingsStore.accountStatus)
    .mockResolvedValue({ connected: true, revision: 2 });
  jest
    .mocked(voiceSettingsStore.accountRevisionMatches)
    .mockImplementation(() => valid);
  jest
    .mocked(voiceSettingsStore.loadMenuResponsesCatalogProof)
    .mockImplementation(async () => ({
      ids,
      isCurrent: id => valid && ids.includes(id),
      shutdownDate: () => undefined,
    }));
  jest
    .mocked(voiceSettingsStore.loadCommittedVoicePair)
    .mockResolvedValue(pair);
  jest
    .mocked(voiceSettingsStore.legacyVoiceRollbackEpoch)
    .mockResolvedValue(null);
  jest.mocked(voiceSettingsStore.consentAccountEpoch).mockResolvedValue(owner);
  jest.mocked(voiceSettingsStore.liveCredentials).mockResolvedValue({
    model: voice,
    apiKey: 'synthetic-never-transmitted',
    credentialEpoch: owner,
  });
});

it('keeps only the documented speech and managed delegation routes from the account', async () => {
  const catalog = await readOpenAiLiveCatalog(2);
  expect(catalog?.ids).toEqual([voice, backend, 'gpt-6-sol']);
  expect(
    await readOpenAiLivePairWitness(2, voice, 'gpt-6.2-sol'),
  ).toBeUndefined();
  expect(
    await readOpenAiLivePairWitness(2, 'gpt-realtime-2.1'),
  ).toBeUndefined();
});

it('does not start as audio-only when the saved delegate no longer qualifies', async () => {
  ids = [voice, 'gpt-6-sol'];
  await expect(loadLiveCallSettings()).rejects.toThrow(
    'availability must be refreshed',
  );
  expect(voiceSettingsStore.legacyVoiceRollbackEpoch).not.toHaveBeenCalled();
  expect(voiceSettingsStore.liveCredentials).not.toHaveBeenCalled();
});

it('keeps the catalog witness until native handoff and retires it on account change', async () => {
  const config = await loadLiveCallSettings();
  expect(config.preferences).toEqual(preferences);
  expect(config.catalogCurrent?.()).toBe(true);
  valid = false;
  expect(config.catalogCurrent?.()).toBe(false);
});

it('permits specifically owned legacy audio without substituting a delegate', async () => {
  jest
    .mocked(voiceSettingsStore.loadCommittedVoicePair)
    .mockResolvedValue(null);
  jest
    .mocked(voiceSettingsStore.legacyVoiceRollbackEpoch)
    .mockResolvedValue(owner);
  await liveVoicePreferencesKeychain.save(owner, preferences);
  ids = [voice];
  await expect(loadLiveCallSettings()).resolves.toMatchObject({
    model: voice,
    preferences,
  });
  jest
    .mocked(voiceSettingsStore.legacyVoiceRollbackEpoch)
    .mockResolvedValue(null);
  jest.mocked(voiceSettingsStore.liveCredentials).mockClear();
  await expect(loadLiveCallSettings()).rejects.toThrow(
    'availability must be refreshed',
  );
  expect(voiceSettingsStore.liveCredentials).not.toHaveBeenCalled();
});

it('keeps announced Live models runnable only as an existing pair', async () => {
  jest
    .mocked(voiceSettingsStore.loadMenuResponsesCatalogProof)
    .mockResolvedValue({
      ids,
      isCurrent: id => valid && ids.includes(id),
      shutdownDate: id => (id === backend ? '2099-01-14' : undefined),
    });
  expect((await readOpenAiLiveCatalog(2))?.ids).toEqual([voice, 'gpt-6-sol']);
  expect(
    await readOpenAiLivePairWitness(2, voice, backend, 'adoption'),
  ).toBeUndefined();
  expect((await readOpenAiLivePairWitness(2, voice, backend))?.()).toBe(true);
});
