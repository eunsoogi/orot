import { mockNativeModulePerTest } from '../../../test-support/installNativeModule';
import { providerSuccess } from '@orot/model-runtime';
import {
  getGenericPassword,
  setGenericPassword,
} from '../../storage/deviceKeychain';
import { SettingsProviderRoute } from '../SettingsProviderRoute';
import { createAppleSelectionOption } from '../../providers/selection/options';
import {
  chatGPTCredentialMutation,
  readChatGPTConsentCredential,
} from '../../providers/chatGPTConsentIdentity';
import { voiceSettingsStore } from '../../voiceSettings/voiceSettingsStore';
import { calendarModelStore } from '../../calendarModelSettings/calendarModelStore';
import { loadLiveResponsesSettings } from '../../voiceSettings/liveResponsesSettings';

const setCalendarTransport = mockNativeModulePerTest(
  'CalendarDecisionsTransport',
);

/** Synthetic stores model owner-scoped display hints without contacting providers. */
export function settingsCatalogFixture() {
  const account = 'synthetic-owner';
  const model = 'synthetic-model';
  const providerId = `chatgpt-plan:${account}:${model}`;
  const files = new Map<string, { username: string; password: string }>();
  jest.mocked(getGenericPassword).mockImplementation(async options => {
    const service = options?.service ?? '';
    const item = files.get(service);
    return item ? { ...item, service, storage: 'keychain' as const } : false;
  });
  jest
    .mocked(setGenericPassword)
    .mockImplementation(async (username, password, options) => {
      const service = options?.service ?? '';
      files.set(service, { username, password });
      return { service, storage: 'keychain' as const };
    });
  let epoch = 'a'.repeat(64);
  let revision = 1;
  const accountListeners = new Set<() => void>();
  const chatListeners = new Set<() => void>();
  const chatSettledListeners = new Set<() => void>();
  jest.mocked(chatGPTCredentialMutation.capture).mockImplementation(() => {
    const exact = epoch;
    return () => epoch === exact;
  });
  jest.mocked(voiceSettingsStore.subscribe).mockImplementation(listener => {
    accountListeners.add(listener);
    return () => {
      accountListeners.delete(listener);
    };
  });
  jest
    .mocked(chatGPTCredentialMutation.subscribe)
    .mockImplementation((listener, onSettled) => {
      chatListeners.add(listener);
      if (onSettled) chatSettledListeners.add(onSettled);
      return () => {
        chatListeners.delete(listener);
        if (onSettled) chatSettledListeners.delete(onSettled);
      };
    });
  jest.mocked(readChatGPTConsentCredential).mockImplementation(async () => {
    const exact = epoch;
    return {
      epoch: exact,
      isCurrent: () => epoch === exact,
      subscribe: () => () => {},
    };
  });
  jest
    .mocked(voiceSettingsStore.consentAccountEpoch)
    .mockImplementation(async () => epoch);
  jest
    .mocked(voiceSettingsStore.accountRevisionMatches)
    .mockImplementation(value => value === revision);
  jest
    .mocked(voiceSettingsStore.accountStatus)
    .mockImplementation(async () => ({ connected: true, revision }));
  jest.mocked(voiceSettingsStore.load).mockResolvedValue({
    mode: 'openai-api',
    model: 'gpt-live-1.1',
    hasApiKey: true,
  });
  jest
    .mocked(voiceSettingsStore.loadDisplayModelCatalog)
    .mockImplementation(async () =>
      revision === 1 ? ['gpt-live-1.1', 'gpt-6-sol', 'gpt-6-luna'] : [],
    );
  jest
    .mocked(voiceSettingsStore.discoverModels)
    .mockImplementation(async () => ({
      revision,
      ids: ['gpt-live-1.1', 'gpt-6-sol', 'gpt-6-luna'],
    }));
  let observed: { epoch: string; revision: number; ids: string[] } | undefined;
  jest
    .mocked(voiceSettingsStore.refreshMenuResponsesCatalog)
    .mockImplementation(async (signal, current) => {
      const owner = epoch;
      const list = await voiceSettingsStore.discoverModels(signal);
      if (
        signal.aborted ||
        !current() ||
        owner !== epoch ||
        list.revision !== revision
      )
        throw new Error('Synthetic catalog retired');
      observed = { ...list, epoch };
      return list;
    });
  jest
    .mocked(voiceSettingsStore.loadMenuResponsesCatalogProof)
    .mockImplementation(async expected => {
      const record = observed;
      const owns = () =>
        record !== undefined &&
        observed === record &&
        record.epoch === epoch &&
        record.revision === revision &&
        expected === revision;
      if (!record || !owns()) return;
      return {
        ids: record.ids,
        isCurrent: id => owns() && record.ids.includes(id),
        shutdownDate: () => undefined,
      };
    });
  jest.mocked(calendarModelStore.load).mockResolvedValue({
    providerId: 'openai-api-decisions',
    modelId: 'gpt-6-luna',
  });
  let grantCurrent = true;
  const savedPreferences = {
    schema: 1,
    language: 'ko',
    voice: 'noeul',
  } as const;
  const committedEpoch = epoch;
  const responsesGeneration = 'c'.repeat(64);
  jest
    .mocked(voiceSettingsStore.loadCommittedVoicePair)
    .mockImplementation(async () =>
      grantCurrent && epoch === committedEpoch
        ? {
            pair: {
              version: 1,
              speechModel: 'gpt-live-1.1',
              backendModel: 'gpt-6-sol',
              credentialEpoch: committedEpoch,
              voiceGeneration: 'a'.repeat(64),
              responsesGeneration,
            },
            preferences: savedPreferences,
          }
        : null,
    );
  let invalidateGrant: (() => void) | undefined;
  jest.mocked(loadLiveResponsesSettings).mockResolvedValue({
    kind: 'active',
    credentialEpoch: epoch,
    nativeGrant: {
      backendModel: 'gpt-6-sol',
      grantID: 'synthetic',
      generation: responsesGeneration,
    },
    savedPreferences,
    current: () => grantCurrent,
    subscribe: listener => {
      invalidateGrant = listener;
      return () => {
        invalidateGrant = undefined;
      };
    },
  });
  setCalendarTransport({
    post: jest.fn(),
    cancel: jest.fn(),
  });
  const listModels = jest
    .fn()
    .mockResolvedValue(
      providerSuccess([
        { id: providerId, slug: model, displayName: 'Synthetic saved model' },
      ]),
    );
  const services = {
    listAccounts: jest.fn(async () => [
      {
        issuedClientID: account,
        requiresSignIn: false,
        hasDirectPlanAccess: true,
      },
    ]),
    listModels,
    signIn: jest.fn(),
    signOut: jest.fn(),
    cancelSignIn: jest.fn(),
  };
  const selectionStore = {
    load: jest.fn(async () => ({ providerId, modelId: model })),
    save: jest.fn(),
    clear: jest.fn(),
  };
  const actions = {
    route: { key: 'synthetic-settings', name: 'settings-provider' },
    onBack: jest.fn(async () => {}),
    push: jest.fn(),
  };
  const route = () => (
    <SettingsProviderRoute
      actions={actions as never}
      onSelectionCommitted={jest.fn()}
      serviceDependencies={
        {
          selectedAi: {
            selectionStore,
            chatGPTServices: services,
            loadAppleOption: async () =>
              createAppleSelectionOption('available', 4096),
          },
        } as never
      }
    />
  );
  return {
    files,
    listModels,
    selectionStore,
    route,
    replaceCredential() {
      epoch = 'b'.repeat(64);
      revision = 2;
      grantCurrent = false;
      invalidateGrant?.();
      for (const listener of accountListeners) listener();
      for (const listener of chatListeners) listener();
      for (const listener of chatSettledListeners) listener();
    },
  };
}
