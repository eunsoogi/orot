import { useEffect, useRef, useState } from 'react';
import { t } from '../i18n';
import type { LiveVoicePreferencesDraft } from './LiveVoicePreferencesPanel';
import {
  restoredToolModel,
  type RestorableLiveResponsesSettings,
} from './liveResponsesSettingsState';
import { liveModel } from './liveVoicePreferences';
import type { SettleVoiceSave } from './useVoiceSaveConsent';
import { voiceSettingsStore } from './voiceSettingsStore';

function preferencesGrantGeneration(saved: RestorableLiveResponsesSettings) {
  return saved.kind === 'active'
    ? saved.nativeGrant.generation
    : saved.preferenceGrantGeneration;
}

type Target = {
  revision: number;
  saved: RestorableLiveResponsesSettings;
  draft: LiveVoicePreferencesDraft;
};

/** Language and voice are already reviewed vocabulary choices for the same
 * model and account, not new model choices or a change to either consent. */
export function useCommittedVoicePreferenceSave(
  target: Target | undefined,
  onSaved: (target: Target) => void,
) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const latest = useRef(target);
  latest.current = target;
  const done = useRef(onSaved);
  done.current = onSaved;
  const action = useRef<object | undefined>(undefined);
  useEffect(
    () => () => {
      action.current = undefined;
    },
    [],
  );
  return {
    busy,
    error,
    async save(settle: SettleVoiceSave = write => write()): Promise<boolean> {
      const candidate = latest.current;
      if (!candidate || action.current) return false;
      const token = {};
      action.current = token;
      const current = () => {
        const next = latest.current;
        return (
          action.current === token &&
          next?.revision === candidate.revision &&
          next.saved === candidate.saved &&
          next.draft === candidate.draft &&
          candidate.saved.current() &&
          voiceSettingsStore.accountRevisionMatches(candidate.revision)
        );
      };
      setBusy(true);
      setError('');
      try {
        if (!current()) return false;
        const paired = await voiceSettingsStore.loadCommittedVoicePair();
        const { saved, draft, revision } = candidate;
        if (
          !current() ||
          !paired ||
          paired.pair.speechModel !== liveModel ||
          paired.pair.credentialEpoch !== draft.owner ||
          paired.pair.credentialEpoch !== saved.credentialEpoch ||
          paired.pair.backendModel !== restoredToolModel(saved) ||
          paired.pair.responsesGeneration !==
            preferencesGrantGeneration(saved) ||
          JSON.stringify(paired.preferences) !==
            JSON.stringify(saved.savedPreferences)
        )
          throw new Error('Voice preference draft no longer current');
        await settle(() =>
          voiceSettingsStore.saveCommittedVoicePairPreferences(
            paired,
            revision,
            draft.preferences,
            current,
          ),
        );
        if (!current()) return false;
        done.current(candidate);
        return true;
      } catch {
        if (current()) setError(t('modelSettings.voiceSaveFailed'));
        return false;
      } finally {
        if (action.current === token) {
          action.current = undefined;
          setBusy(false);
        }
      }
    },
  };
}

/** Authority to change the existing pair's vocabulary choices does not come
 * from the display cache. New model drafts still require fresh discovery. */
export function useCommittedVoicePreferenceForm(input: {
  feature: boolean;
  owned: boolean;
  catalog: { revision: number | null; connected: boolean };
  selection: {
    mode: string;
    model: string;
    savedMode?: string;
    savedModel: string | null;
    active?: boolean;
    pairAwaitingActivation: boolean;
    busy: boolean;
    failedLoad: boolean;
  };
  active: boolean;
  tool?: { revision: number; model: string };
  saved?: RestorableLiveResponsesSettings;
  preferences?: { revision: number; draft: LiveVoicePreferencesDraft | null };
  onSaved: (target: Target) => void;
}) {
  const {
    feature,
    owned,
    catalog,
    selection,
    active,
    tool,
    saved,
    preferences,
  } = input;
  const revision = catalog.revision;
  const editable =
    feature &&
    owned &&
    revision !== null &&
    catalog.connected &&
    !selection.pairAwaitingActivation &&
    !selection.busy &&
    !selection.failedLoad &&
    selection.mode === 'openai-api' &&
    selection.mode === selection.savedMode &&
    selection.model === selection.savedModel &&
    saved !== undefined &&
    Boolean(preferencesGrantGeneration(saved)) &&
    saved.current() &&
    Boolean(saved.savedPreferences) &&
    tool?.revision === revision &&
    tool.model === restoredToolModel(saved);
  const draft =
    revision === preferences?.revision ? preferences.draft : undefined;
  const target =
    editable &&
    active &&
    saved &&
    revision !== null &&
    draft?.dirty &&
    draft.owner === saved.credentialEpoch
      ? { revision, saved, draft }
      : undefined;
  return {
    ...useCommittedVoicePreferenceSave(target, input.onSaved),
    editable,
    onlyPreferences: Boolean(target),
  };
}
