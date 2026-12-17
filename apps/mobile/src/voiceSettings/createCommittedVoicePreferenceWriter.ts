import type { SettingsVoicePairSelection } from '../storage/settingsVoicePairSelection';
import {
  readLivePreferences,
  voicesForLanguage,
  type Preferences,
} from './liveVoicePreferences';
import {
  referencesVoicePairSelection,
  type VoicePairDeviceCandidate,
} from './voicePairDeviceCandidate';
import type { StoredVoiceSettings } from './voiceSettingsTypes';

/** Nonsecret preferences can change without proposing replacement models,
 * touching grants, or admitting a different account or committed pair. */
export function createCommittedVoicePreferenceWriter(
  input: {
    read: () => Promise<StoredVoiceSettings>;
    write: (value: StoredVoiceSettings) => Promise<void>;
    enqueue: (work: () => Promise<void>) => Promise<void>;
    currentRevision: () => number;
  },
  readCurrent: (
    value: StoredVoiceSettings,
  ) => Promise<VoicePairDeviceCandidate | null>,
  captureDisplayWitness: (
    value: StoredVoiceSettings,
    pair: SettingsVoicePairSelection,
    revision: number,
  ) => Promise<(() => boolean) | null>,
) {
  return async function saveCommittedVoicePairPreferences(
    expected: VoicePairDeviceCandidate,
    revision: number,
    preferences: Preferences,
    current: () => boolean,
  ) {
    const parsed = readLivePreferences(preferences);
    const fresh = () => current() && revision === input.currentRevision();
    if (
      parsed.kind !== 'ready' ||
      !fresh() ||
      (parsed.value.language !== 'auto' &&
        !voicesForLanguage(parsed.value.language).includes(parsed.value.voice))
    )
      throw new Error('Voice preference owner unavailable');
    await input.enqueue(async () => {
      const before = await input.read();
      const committed = await readCurrent(before);
      if (
        !fresh() ||
        !referencesVoicePairSelection(committed, expected.pair) ||
        JSON.stringify(committed?.preferences) !==
          JSON.stringify(expected.preferences)
      )
        throw new Error('Voice preference owner changed');
      const authorized = await captureDisplayWitness(
        before,
        expected.pair,
        revision,
      );
      if (!fresh() || !authorized?.())
        throw new Error('Voice preference permission unavailable');
      await input.write({
        ...before,
        pairCandidates: before.pairCandidates!.map(candidate =>
          referencesVoicePairSelection(candidate, expected.pair)
            ? { ...candidate, preferences: parsed.value }
            : candidate,
        ),
      });
      const actual = await readCurrent(await input.read());
      if (
        !fresh() ||
        !authorized() ||
        !referencesVoicePairSelection(actual, expected.pair) ||
        JSON.stringify(actual?.preferences) !== JSON.stringify(parsed.value)
      )
        throw new Error('Voice preference publication unavailable');
    });
  };
}
