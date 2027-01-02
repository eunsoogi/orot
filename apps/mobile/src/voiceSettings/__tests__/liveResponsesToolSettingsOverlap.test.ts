import { SETTINGS_CONSENT_CATALOG_VERSION } from '../../agent/execution/settingsConsentCatalog';
import { liveResponsesActivePolicy } from '../liveResponsesActivePolicy';
import { loadLiveResponsesSettings } from '../liveResponsesSettings';
import { binding } from '../liveResponsesSettingsBinding';
import { liveModel as mockSpeech } from '../liveVoicePreferences';
import {
  liveResponsesCommonToolsPermissions,
  liveResponsesPermissions,
  liveResponsesProviderId,
  liveResponsesRecipient,
  liveResponsesSlot,
} from '../liveResponsesSettingsIdentity';

const mockPair = jest.fn();
const mockReview = jest.fn();
const mockAudio = jest.fn();
const mockAudioWitness = jest.fn();
const mockCredential = jest.fn();
const mockCapture = jest.fn();
const mockReadGrant = jest.fn();
const mockReadBinding = jest.fn();
const mockWrite = jest.fn();

jest.mock('../voiceSettingsStore', () => ({
  voiceSettingsStore: {
    loadCommittedVoicePair: (...args: unknown[]) => mockPair(...args),
    liveCredentials: (...args: unknown[]) => mockCredential(...args),
    accountStatus: async () => ({ connected: true, revision: 1 }),
    accountRevisionMatches: (revision: number) => revision === 1,
    loadMenuResponsesCatalogProof: async () => ({
      ids: [mockSpeech, mockBackendModel],
      isCurrent: (id: string) => id === mockSpeech || id === mockBackendModel,
    }),
  },
}));
jest.mock('../voiceConsentIdentity', () => ({
  apiCredentialMutation: { capture: () => mockCapture() },
  voiceSelectionMutation: { capture: () => mockCapture() },
}));
jest.mock('../../agent/execution/consentRevision', () => ({
  consentRevision: () => 0,
  canReuseConsent: () => true,
}));
jest.mock('../../storage/settingsConsentAuthority', () => ({
  settingsConsentAuthority: (slot: string) =>
    slot === 'voice'
      ? { current: () => mockAudio(), witness: () => mockAudioWitness() }
      : { reviewState: () => mockReview(), revoke: () => mockWrite() },
}));
jest.mock('../../storage/settingsConsentRepository', () => ({
  settingsConsentRepository: async () => ({
    read: (slot: string) => mockReadGrant(slot),
    write: () => mockWrite(),
  }),
}));
jest.mock('../../storage/deviceKeychain', () => ({
  getGenericPassword: (options?: unknown) => mockReadBinding(options),
  setGenericPassword: () => mockWrite(),
}));

const epoch = 'a'.repeat(64);
const voiceGeneration = 'b'.repeat(64);
const responsesGeneration = 'c'.repeat(64);
const mockBackendModel = 'gpt-6-luna';
const backendModel = mockBackendModel;

function hold<T>() {
  let release!: (value: T) => void;
  const promise = new Promise<T>(resolve => {
    release = resolve;
  });
  return { promise, release };
}

/** Synthetic Settings ports keep device Keychain and protected SQL out of the
 * fixture. The exact loader controls scheduling, identity, and final admission. */
it.each([
  'alias',
  'startup',
  'authority-retired',
  'credential-retired',
  'generation-mismatch',
] as const)(
  're-proves the same Live Settings grant without serializing alias metadata: %s',
  async mode => {
    jest.resetAllMocks();
    let owner = true;
    let authority = true;
    const paired = {
      pair: {
        voiceGeneration,
        responsesGeneration:
          mode === 'generation-mismatch' ? 'd'.repeat(64) : responsesGeneration,
        credentialEpoch: epoch,
        backendModel,
      },
    };
    const review = {
      kind: 'active',
      generation: responsesGeneration,
      current: () => authority,
    } as const;
    const pair = hold<typeof paired>();
    const state = hold<typeof review>();
    const reviewEntered = hold<void>();
    const audio = hold<{ generation: string }>();
    const audioEntered = hold<void>();
    mockPair.mockReturnValue(pair.promise);
    mockReview.mockImplementation(() => {
      reviewEntered.release(undefined);
      return state.promise;
    });
    mockCapture.mockReturnValue(() => owner);
    mockAudio.mockImplementation(() => {
      audioEntered.release(undefined);
      return audio.promise;
    });
    mockAudioWitness.mockReturnValue(() => authority);
    mockCredential.mockResolvedValue({ credentialEpoch: epoch });
    mockReadGrant.mockResolvedValue({
      catalogVersion: SETTINGS_CONSENT_CATALOG_VERSION,
      identity: {
        providerId: liveResponsesProviderId,
        modelId: backendModel,
        recipient: liveResponsesRecipient,
        authorityGeneration: responsesGeneration,
        credentialEpoch: epoch,
      },
      permissions: liveResponsesPermissions,
    });
    const pending = loadLiveResponsesSettings(
      epoch,
      mode === 'startup' ? undefined : 'tool-reproof',
    );
    expect(mockPair).toHaveBeenCalledTimes(1);
    expect(mockReview).toHaveBeenCalledTimes(mode === 'startup' ? 0 : 1);
    expect(mockAudio).not.toHaveBeenCalled();
    expect(mockCredential).not.toHaveBeenCalled();
    expect(mockReadGrant).not.toHaveBeenCalled();

    if (mode === 'authority-retired') authority = false;
    if (mode === 'credential-retired') owner = false;
    pair.release(paired);
    await reviewEntered.promise;
    state.release(review);
    if (mode === 'alias' || mode === 'startup') {
      await audioEntered.promise;
      expect(mockAudio).toHaveBeenCalledTimes(1);
      expect(mockCredential).toHaveBeenCalledTimes(mode === 'startup' ? 0 : 1);
      expect(mockReadGrant).not.toHaveBeenCalled();
      audio.release({ generation: voiceGeneration });
    }
    const result = await pending;
    expect(mockReadBinding).not.toHaveBeenCalled();
    expect(mockWrite).not.toHaveBeenCalled();
    if (mode !== 'alias' && mode !== 'startup') {
      expect(result).toEqual({ kind: 'unavailable' });
      expect(mockAudio).not.toHaveBeenCalled();
      expect(mockCredential).not.toHaveBeenCalled();
      expect(mockReadGrant).not.toHaveBeenCalled();
      return;
    }
    expect(result).toMatchObject({
      kind: 'active',
      credentialEpoch: epoch,
      nativeGrant: {
        backendModel,
        generation: responsesGeneration,
        grantID: responsesGeneration + '-model',
      },
    });
    expect(mockCredential).toHaveBeenCalledTimes(2);
    expect(mockReadGrant).toHaveBeenCalledTimes(1);
    expect(mockReadGrant).toHaveBeenCalledWith(liveResponsesSlot);
    if (result.kind !== 'active')
      throw new Error('Expected the exact synthetic receipt.');
    expect(result.current()).toBe(true);
    authority = false;
    expect(result.current()).toBe(false);
  },
);

it.each(['allow', 'deny-common', 'deny-aggregate'] as const)(
  'overlaps v3 device witness reads without relaxing either check: %s',
  async mode => {
    jest.resetAllMocks();
    const commonRead = hold<unknown>();
    const aggregateRead = hold<unknown>();
    mockReadBinding.mockImplementation(
      (options?: { readonly service?: string }) =>
        options?.service?.includes('live-conversation-tools-policy')
          ? commonRead.promise
          : aggregateRead.promise,
    );
    const identity = {
      backendModel,
      credentialEpoch: epoch,
      generation: responsesGeneration,
      grantID: responsesGeneration + '-model',
    };
    const pending = liveResponsesActivePolicy(
      {
        version: 1,
        catalogVersion: SETTINGS_CONSENT_CATALOG_VERSION,
        identity: {
          providerId: liveResponsesProviderId,
          modelId: backendModel,
          recipient: liveResponsesRecipient,
          authorityGeneration: responsesGeneration,
          credentialEpoch: epoch,
        },
        permissions: liveResponsesCommonToolsPermissions,
      },
      binding(responsesGeneration, epoch, backendModel),
      voiceGeneration,
    );
    // Both Keychain witness reads start before either resolves.
    expect(mockReadBinding).toHaveBeenCalledTimes(2);
    commonRead.release(
      mode === 'deny-common'
        ? false
        : {
            username: 'live-conversation-tools-policy',
            password: JSON.stringify({
              scope: 'selected-live-conversation-local-tools-v3',
              providerId: liveResponsesProviderId,
              recipient: liveResponsesRecipient,
              ...identity,
              voiceGeneration,
            }),
          },
    );
    aggregateRead.release(
      mode === 'deny-aggregate'
        ? false
        : {
            username: 'live-aggregate-policy',
            password: JSON.stringify({
              scope: 'selected-live-heart-rate-aggregate-v2',
              providerId: liveResponsesProviderId,
              recipient: liveResponsesRecipient,
              ...identity,
            }),
          },
    );
    expect(await pending).toBe(
      mode === 'allow' ? 'common-tools-v3' : undefined,
    );
  },
);
