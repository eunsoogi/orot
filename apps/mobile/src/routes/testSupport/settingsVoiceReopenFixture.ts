import {
  getGenericPassword,
  setGenericPassword,
} from '../../storage/deviceKeychain';
import { createConsentAuthority } from '../../agent/execution/consentAuthority';
import {
  liveVoiceModelId,
  liveVoiceProviderId,
  liveVoiceRecipient,
} from '../../agent/execution/liveVoiceSettingsIdentity';
import {
  SETTINGS_CONSENT_CATALOG_VERSION,
  settingsPermissionsForFeature,
} from '../../agent/execution/settingsConsentCatalog';
import { settingsConsentAuthority } from '../../storage/settingsConsentAuthority';
import { createSettingsConsentStorage } from '../../storage/settingsConsentStorage';
import type { SettingsVoicePairSelection } from '../../storage/settingsVoicePairSelection';
import {
  liveResponsesProviderId,
  liveResponsesRecipient,
} from '../../voiceSettings/liveResponsesSettingsIdentity';
import { voiceSettingsStore } from '../../voiceSettings/voiceSettingsStore';

export const key = 'synthetic-original-key';

export function installSyntheticKeychain() {
  const items = new Map<string, { username: string; password: string }>();
  jest.mocked(getGenericPassword).mockImplementation(async options => {
    const service = options?.service ?? '';
    const item = items.get(service);
    return item ? { ...item, service, storage: 'keychain' as const } : false;
  });
  jest
    .mocked(setGenericPassword)
    .mockImplementation(async (username, password, options) => {
      const service = options?.service ?? '';
      items.set(service, { username, password });
      return { service, storage: 'keychain' as const };
    });
  return items;
}

/** Seed the prior completed review through the real protected-row and device
 * publication APIs. Only the OS storage and authority persistence are faked. */
export async function publishSavedPair(
  store: ReturnType<typeof createSettingsConsentStorage>,
  tool: SettingsVoicePairSelection['backendModel'] = 'gpt-6-sol',
) {
  await voiceSettingsStore.setAccountKey(key);
  const credentialEpoch = await voiceSettingsStore.consentAccountEpoch();
  if (!credentialEpoch) throw new Error('Missing synthetic credential');
  const { revision } = await voiceSettingsStore.accountStatus();
  const pair: SettingsVoicePairSelection = {
    version: 1,
    speechModel: liveVoiceModelId,
    backendModel: tool,
    credentialEpoch,
    voiceGeneration: 'a'.repeat(64),
    responsesGeneration: 'b'.repeat(64),
  };
  const slots = {
    voice: [
      pair.voiceGeneration,
      liveVoiceProviderId,
      pair.speechModel,
      liveVoiceRecipient,
    ],
    'voice-responses': [
      pair.responsesGeneration,
      liveResponsesProviderId,
      pair.backendModel,
      liveResponsesRecipient,
    ],
  } as const;
  const owner = (generation: string) => {
    let state: Awaited<
      ReturnType<Parameters<typeof createConsentAuthority>[0]['read']>
    > = {
      version: 1,
      status: 'active',
      generation,
    };
    return createConsentAuthority(
      {
        read: async () => state,
        write: async next => {
          state = next;
        },
      },
      () => 'c'.repeat(64),
    );
  };
  const audio = owner(pair.voiceGeneration);
  const tools = owner(pair.responsesGeneration);
  jest.mocked(settingsConsentAuthority).mockImplementation(slot => {
    if (slot === 'voice') return audio;
    if (slot === 'voice-responses') return tools;
    throw new Error(`Unexpected authority ${slot}`);
  });
  const current = () => true;
  await voiceSettingsStore.stageVoicePair(
    { pair, preferences: { schema: 1, language: 'ko', voice: 'noeul' } },
    revision,
    current,
  );
  const entries = await Promise.all(
    (['voice', 'voice-responses'] as const).map(async slot => {
      const [generation, providerId, modelId, recipient] = slots[slot];
      const token = `${generation}-model`;
      await store.stage(slot, token, {
        version: 1,
        catalogVersion: SETTINGS_CONSENT_CATALOG_VERSION,
        identity: {
          providerId,
          modelId,
          recipient,
          credentialEpoch,
          authorityGeneration: generation,
        },
        permissions: settingsPermissionsForFeature(slot, providerId),
      });
      return { slot, token, domain: 'model' as const };
    }),
  );
  await store.activateJointScopes(entries, current, true, pair);
  await voiceSettingsStore.activateVoicePair(pair, revision, current);
  return pair;
}
