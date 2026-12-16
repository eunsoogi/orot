import { buildVoiceSettingsOptions } from './buildVoiceSettingsOptions';
import { useEffect, useState, type ComponentProps } from 'react';
import {
  useVoiceSettingsSavePresentation,
  type VoiceSettingsPanelProps,
} from './useVoiceSettingsSavePresentation';
import { useVoiceCatalog } from './useVoiceCatalog';
import { useVoiceSelection } from './useVoiceSelection';
import {
  hasLiveResponsesRuntime,
  hasLiveVoiceRuntime,
} from './voiceRuntimeCapability';
import { liveModel } from './liveVoicePreferences';
import { useModelSettingsServices } from '../agent/execution/ModelSettingsServices';
import { voiceSettingsStore } from './voiceSettingsStore';
import { VoiceModelChoices } from './VoiceModelChoices';
import type { LiveVoicePreferencesDraft } from './LiveVoicePreferencesPanel';
import type { LiveResponsesBackend } from './liveResponsesSettingsIdentity';
import {
  useCurrentVoicePairPreview,
  usePreviouslyReviewedVoicePair,
} from './usePreviouslyReviewedVoicePair';
import {
  restoredToolModel,
  type RestorableLiveResponsesSettings,
} from './liveResponsesSettingsState';
import { useOpenAiVoicePairSave } from './useOpenAiVoicePairSave';
import { VoiceSettingsPresentation } from './VoiceSettingsPresentation';
import {
  resolveVoiceFeatureDraft,
  type ReviewedVoiceTool,
} from './voiceFeatureDraftState';
/** Local and API providers are sibling sections; a hidden tab must not own navigation actions. */
export function VoiceSettingsPanel({
  onOpenAccounts,
  active = true,
  livePreferences,
  featureSection,
  onFeatureBusy,
}: VoiceSettingsPanelProps) {
  const { voice, voicePair } = useModelSettingsServices();
  const catalog = useVoiceCatalog();
  const selection = useVoiceSelection(catalog);
  const { mode, model, savedModel, savedMode, busy, failedLoad, message } =
    selection;
  const [tool, setTool] = useState<{
    revision: number;
    model: LiveResponsesBackend;
    restored?: RestorableLiveResponsesSettings;
  }>();
  const [preferences, setPrefs] = useState<{
    revision: number;
    draft: LiveVoicePreferencesDraft | null;
  }>();
  const [speechRevision, setSpeechRevision] = useState<number>();
  const [completedReview, setCompletedReview] = useState<{
    revision: number;
    backend: LiveResponsesBackend;
  }>();
  const [reviewedTool, setReviewedTool] = useState<ReviewedVoiceTool>();
  const [preferencesRevision, setPreferencesRevision] = useState(0);
  const revision = catalog.revision;
  const knownPair =
    catalog.ids.includes(liveModel) && catalog.toolIds.length > 0;
  const eligible =
    revision !== null &&
    (voicePair?.runtimeAvailable ??
      (hasLiveVoiceRuntime() && hasLiveResponsesRuntime())) &&
    knownPair;
  const apiSelectable = catalog.fresh && eligible && catalog.connected;
  const saved = useCurrentVoicePairPreview(
    mode === savedMode && tool?.revision === revision
      ? tool?.restored
      : undefined,
    revision,
  );
  // A partial cache can omit either saved model. Add the proven pair to the
  // read-only view while fresh selection and Save still use the catalog alone.
  const preview =
    catalog.fresh || !saved ? undefined : restoredToolModel(saved);
  usePreviouslyReviewedVoicePair({
    revision,
    eligible:
      // Compact feature cards remain visible before their draft is engaged.
      (active || Boolean(featureSection)) &&
      (knownPair || !catalog.fresh) &&
      catalog.connected &&
      !selection.pairAwaitingActivation &&
      savedMode === 'openai-api' &&
      savedModel === liveModel &&
      mode === savedMode &&
      model === savedModel &&
      voice === voiceSettingsStore,
    hasSpeechDraft: speechRevision === revision,
    hasToolDraft: tool?.revision === revision,
    freshToolModels: catalog.fresh ? catalog.toolIds : null,
    restore: (owner, restored, fields) => {
      if (fields.speech) setSpeechRevision(owner);
      if (!fields.tool) return;
      setReviewedTool({ revision: owner, model: restoredToolModel(restored) });
      setTool({
        revision: owner,
        model: restoredToolModel(restored),
        restored,
      });
    },
  });
  const { pair, apiDraft, draftDirty, blockedField } = resolveVoiceFeatureDraft(
    selection,
    catalog,
    apiSelectable,
    speechRevision,
    tool,
    reviewedTool,
    preferences,
  );
  const pairedSave = useOpenAiVoicePairSave({
    active: active && !failedLoad && !busy,
    pair,
    commonTools: voicePair?.commonTools,
    commit: voicePair?.commit,
    preferences:
      preferences?.revision === revision
        ? preferences.draft?.preferences
        : undefined,
    onStarted: selection.clearSaveMessage,
    onSaved: value => {
      selection.markPairSaved(
        value.speechModel,
        draftDirty || selection.pairAwaitingActivation,
      );
      setReviewedTool({
        revision: value.accountRevision,
        model: value.backendModel,
      });
      if (featureSection) {
        setPrefs(undefined);
        setPreferencesRevision(previous => previous + 1);
      }
      setCompletedReview({
        revision: value.accountRevision,
        backend: value.backendModel,
      });
    },
    onUnavailable: selection.markPairUnavailable,
  });
  const saveDisabled =
    busy || failedLoad || pairedSave.busy || (apiDraft ? !pair : !draftDirty);
  const saving = pairedSave.busy || selection.saving;
  useEffect(() => {
    onFeatureBusy?.(draftDirty, saving);
  }, [draftDirty, saving, onFeatureBusy]);
  const { saveLabel, requestSave, inline } = useVoiceSettingsSavePresentation({
    active,
    featureSection,
    saveDisabled,
    failedLoad,
    blockedField,
    apiDraft,
    saving,
    selection,
    pairedSave,
  });
  const choose: ComponentProps<typeof VoiceModelChoices>['onChoose'] = (
    nextMode,
    id,
  ) => {
    if (nextMode === 'openai-api' && revision !== null)
      setSpeechRevision(revision);
    else if (nextMode === 'local') {
      setSpeechRevision(undefined);
      setTool(undefined);
    }
    selection.choose(nextMode, id);
  };
  const { apiOptions, choices, compactDetails, tools } =
    buildVoiceSettingsOptions({
      selection: {
        model,
        apiSelectable,
        knownPair,
        active,
        failedLoad,
        busy,
        preview,
        speechRevision,
      },
      pair: {
        catalog,
        saved,
        livePreferences,
        preferencesRevision: featureSection ? preferencesRevision : undefined,
        canEditPreferences: voice === voiceSettingsStore,
        pairedSave,
        saveDisabled,
        completedReview,
        tool,
        setPrefs,
        setTool,
        requestSave,
        choose,
        compact: Boolean(featureSection),
      },
    });
  return (
    <VoiceSettingsPresentation
      section={featureSection}
      active={active}
      overlay={pairedSave.disclosureSheet}
      compactDetails={compactDetails}
      compact={{
        catalog,
        mode,
        model,
        busy: busy || pairedSave.busy || failedLoad,
        apiSelectable,
        onChoose: choose,
        tools,
      }}
      legacy={{
        api: apiOptions,
        catalog,
        onOpenAccounts,
        apiFirst: savedMode === 'openai-api',
        local: choices('local'),
      }}
      save={{
        label: saveLabel,
        inline,
        disabled: saveDisabled,
        declined: pairedSave.declined,
        message:
          pairedSave.error || (featureSection && failedLoad ? '' : message),
        onSave: requestSave,
      }}
    />
  );
}
