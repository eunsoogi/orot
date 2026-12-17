import { useVoiceSettingsDrafts } from './useVoiceSettingsDrafts';
import { useCommittedVoicePreferenceForm } from './useCommittedVoicePreferenceSave';
import { buildVoiceSettingsOptions } from './buildVoiceSettingsOptions';
import { useEffect, type ComponentProps } from 'react';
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
import {
  useCurrentVoicePairPreview,
  usePreviouslyReviewedVoicePair,
} from './usePreviouslyReviewedVoicePair';
import { restoredToolModel } from './liveResponsesSettingsState';
import { useOpenAiVoicePairSave } from './useOpenAiVoicePairSave';
import { VoiceSettingsPresentation } from './VoiceSettingsPresentation';
import { resolveVoiceFeatureDraft } from './voiceFeatureDraftState';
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
  const {
    tool: [tool, setTool],
    preferences: [preferences, setPrefs],
    speech: [speechRevision, setSpeechRevision],
    review: [completedReview, setCompletedReview],
    reviewed: [reviewedTool, setReviewedTool],
    revision: preferencesRevision,
    reloadPreferences,
  } = useVoiceSettingsDrafts();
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
  // Show the proven pair despite partial cache; only new models require fresh discovery.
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
  const savedPreferenceWrite = useCommittedVoicePreferenceForm({
    feature: Boolean(featureSection),
    owned: voice === voiceSettingsStore,
    catalog,
    selection,
    active,
    tool,
    saved,
    preferences,
    onSaved: target => {
      reloadPreferences({
        owner: target.revision,
        receipt: target.saved,
        preferences: target.draft.preferences,
      });
      selection.markPairSaved(liveModel, true);
    },
  });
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
      if (featureSection) reloadPreferences();
      setCompletedReview({
        revision: value.accountRevision,
        backend: value.backendModel,
      });
    },
    onUnavailable: selection.markPairUnavailable,
  });
  const saveDisabled =
    busy ||
    failedLoad ||
    pairedSave.busy ||
    savedPreferenceWrite.busy ||
    (apiDraft ? !pair && !savedPreferenceWrite.onlyPreferences : !draftDirty);
  const saving =
    pairedSave.busy || selection.saving || savedPreferenceWrite.busy;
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
    preferenceSave: savedPreferenceWrite.onlyPreferences
      ? savedPreferenceWrite.save
      : undefined,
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
        savedPreferencesEditable: savedPreferenceWrite.editable,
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
          savedPreferenceWrite.error ||
          pairedSave.error ||
          (featureSection && failedLoad ? '' : message),
        onSave: requestSave,
      }}
    />
  );
}
