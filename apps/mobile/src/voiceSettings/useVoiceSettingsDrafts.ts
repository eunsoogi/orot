import type { Preferences } from './liveVoicePreferences';
import { useState } from 'react';
import type { LiveVoicePreferencesDraft } from './LiveVoicePreferencesPanel';
import type { LiveResponsesBackend } from './liveResponsesSettingsIdentity';
import type { RestorableLiveResponsesSettings } from './liveResponsesSettingsState';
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
    speech: useState<number>(),
    review: useState<{ revision: number; backend: LiveResponsesBackend }>(),
    reviewed: useState<ReviewedVoiceTool>(),
  };
}
