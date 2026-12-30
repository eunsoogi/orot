import type { Preferences } from './liveVoicePreferences';
import { useState } from 'react';
import type { LiveVoicePreferencesDraft } from './LiveVoicePreferencesPanel';
import type { LiveResponsesBackend } from './liveResponsesSettingsIdentity';
import type { RestorableLiveResponsesSettings } from './liveResponsesSettingsState';
import type { VoiceMode } from './voiceSettingsTypes';
import type { ReviewedVoiceTool } from './voiceFeatureDraftState';

/** These drafts belong to the mounted form; none is a persisted pair proof. */
export function useVoiceSettingsDrafts() {
  const tool = useState<{
    revision: number;
    model: LiveResponsesBackend;
    restored?: RestorableLiveResponsesSettings;
  }>();
  const preferences = useState<{
    revision: number;
    draft: LiveVoicePreferencesDraft | null;
  }>();
  const revision = useState(0);
  const speech = useState<number>();
  const reviewed = useState<ReviewedVoiceTool>();
  const reloadPreferences = (saved?: {
    owner: number;
    receipt: RestorableLiveResponsesSettings;
    preferences: Preferences;
  }) => {
    if (saved)
      tool[1](previous =>
        previous?.revision === saved.owner
          ? {
              ...previous,
              restored: {
                ...saved.receipt,
                savedPreferences: saved.preferences,
              },
            }
          : previous,
      );
    preferences[1](undefined);
    revision[1](value => value + 1);
  };
  return {
    tool,
    preferences,
    revision: revision[0],
    reloadPreferences,
    speech,
    reviewed,
    // Choosing the saved voice or tool again is a choice too: with no reviewed tool left
    // it can be saved, and that save asks for a consent that is missing.
    pickSpeech(mode: VoiceMode, current: number | null) {
      if (mode === 'local') {
        speech[1](undefined);
        tool[1](undefined);
      } else if (current !== null) speech[1](current);
      reviewed[1](undefined);
    },
    pickTool(value: ReviewedVoiceTool) {
      reviewed[1](undefined);
      tool[1](value);
    },
  };
}
