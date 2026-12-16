import type { LiveVoicePreferencesDraft } from './LiveVoicePreferencesPanel';
import type { LiveResponsesBackend } from './liveResponsesSettingsIdentity';

export type ReviewedVoiceTool = Readonly<{
  revision: number;
  model: LiveResponsesBackend;
}>;

/** Only a user change within the currently selected account owns a route draft. */
export function hasVoicePairEdits(
  revision: number | null,
  tool?: ReviewedVoiceTool,
  reviewed?: ReviewedVoiceTool,
  preferences?: { revision: number; draft: LiveVoicePreferencesDraft | null },
) {
  return (
    revision !== null &&
    ((tool?.revision === revision &&
      (reviewed?.revision !== revision || reviewed.model !== tool.model)) ||
      (preferences?.revision === revision && preferences.draft?.dirty === true))
  );
}
