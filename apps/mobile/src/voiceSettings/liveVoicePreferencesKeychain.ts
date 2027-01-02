import {
  ACCESSIBLE,
  getGenericPassword,
  setGenericPassword,
} from '../storage/deviceKeychain';
import { createLiveVoicePreferenceStore } from './liveVoicePreferenceStore';
import { voiceSettingsStore } from './voiceSettingsStore';
import { liveModel } from './liveVoicePreferences';
import { readOpenAiLivePairWitness } from './openAiLiveCatalog';
import { voiceSelectionMutation } from './voiceConsentIdentity';

const service = 'com.orot.mobile.live-voice-preferences.v1';

/** The existing device-only API credential owns the separate, nonsecret voice preferences. */
export const liveVoicePreferencesKeychain = createLiveVoicePreferenceStore({
  currentOwner: () => voiceSettingsStore.consentAccountEpoch(false),
  async read() {
    const record = await getGenericPassword({ service });
    return record ? (JSON.parse(record.password) as unknown) : undefined;
  },
  async write(record) {
    const result = await setGenericPassword(
      'live-voice-preferences',
      JSON.stringify(record),
      {
        service,
        accessible: ACCESSIBLE.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
      },
    );
    if (!result) throw new Error('Live preferences could not be saved');
  },
});

/** Candidate startup obtains one immutable snapshot for this call. Distinct Live
 * settings consent/broker must validate ownership before carrying credentials. */
export async function loadLiveCallSettings(): Promise<
  Readonly<
    Awaited<ReturnType<typeof voiceSettingsStore.liveCredentials>> & {
      preferences: import('./liveVoicePreferences').Preferences;
      catalogCurrent?: () => boolean;
    }
  >
> {
  const selection = voiceSelectionMutation.capture();
  const account = await voiceSettingsStore.accountStatus();
  if (!selection?.() || !account.connected)
    throw new Error('Live model availability must be refreshed');
  // A missing active pair is audio-only only when the exact legacy owner can
  // prove there is no paired selection or unfinished activation.
  const pair = await voiceSettingsStore.loadCommittedVoicePair();
  const owner =
    pair?.pair.credentialEpoch ??
    (await voiceSettingsStore.legacyVoiceRollbackEpoch());
  const catalog = await readOpenAiLivePairWitness(
    account.revision,
    pair?.pair.speechModel ?? liveModel,
    pair?.pair.backendModel,
  );
  const catalogCurrent = () => selection() && catalog?.() === true;
  if (!owner || !catalogCurrent())
    throw new Error('Live model availability must be refreshed');

  const result = pair
    ? { kind: 'ready' as const, owner, preferences: pair.preferences }
    : await liveVoicePreferencesKeychain.load();
  if (!catalogCurrent() || result.kind !== 'ready' || result.owner !== owner)
    throw new Error('Live preferences unavailable or account changed');

  const credentials = await voiceSettingsStore.liveCredentials();
  const current = await voiceSettingsStore.liveCredentials();
  const activePair = pair
    ? await voiceSettingsStore.loadCommittedVoicePair()
    : null;
  const ownerStillCurrent = pair
    ? activePair?.pair.voiceGeneration === pair.pair.voiceGeneration &&
      activePair?.pair.responsesGeneration === pair.pair.responsesGeneration
    : (await voiceSettingsStore.legacyVoiceRollbackEpoch()) === owner;
  if (
    !ownerStillCurrent ||
    !catalogCurrent() ||
    credentials.credentialEpoch !== owner ||
    current.credentialEpoch !== credentials.credentialEpoch ||
    current.apiKey !== credentials.apiKey
  )
    throw new Error('Live preferences unavailable or account changed');
  return Object.freeze({
    ...credentials,
    preferences: result.preferences,
    catalogCurrent,
  });
}
