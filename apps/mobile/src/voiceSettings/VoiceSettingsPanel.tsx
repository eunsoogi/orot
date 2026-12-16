import { buildVoiceSettingsOptions } from './buildVoiceSettingsOptions';
import type { FeatureSectionState } from '../providers/selection/FeatureSectionState';
import { t } from '../i18n';
import { useEffect, useState, type ComponentProps } from 'react';
import { useFeatureModelCommit } from '../providers/selection/FeatureModelCommitSurface';
import { useVoiceSettingsRouteSave } from './useVoiceSettingsRouteSave';
import { useVoiceCatalog } from './useVoiceCatalog';
import { useVoiceSelection } from './useVoiceSelection';
import { hasLiveResponsesRuntime, hasLiveVoiceRuntime } from './voiceRuntimeCapability';
import { liveModel } from './liveVoicePreferences';
import { useModelSettingsServices } from '../agent/execution/ModelSettingsServices';
import { voiceSettingsStore } from './voiceSettingsStore';
import { VoiceModelChoices } from './VoiceModelChoices';
import { LiveVoicePreferencesPanel } from './LiveVoicePreferencesPanel';
import type { LiveVoicePreferencesDraft } from './LiveVoicePreferencesPanel';
import type { LiveResponsesBackend } from './liveResponsesSettingsIdentity';
import { selectOpenAiVoicePair } from './reviewOpenAiVoicePair';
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
import { hasVoicePairEdits, type ReviewedVoiceTool } from './voiceFeatureDraftState';
/** Local and API providers are sibling sections; a hidden tab must not own navigation actions. */
export function VoiceSettingsPanel({
  onOpenAccounts,
  active = true,
  livePreferences,
  featureSection,
  onFeatureBusy,
}: {
  readonly onOpenAccounts?: () => void;
  readonly active?: boolean;
  readonly onFeatureBusy?: (pending: boolean, saving: boolean) => void;
  readonly featureSection?: FeatureSectionState;
  readonly livePreferences?: ComponentProps<typeof LiveVoicePreferencesPanel>;
}) {
  const { voice, voicePair } = useModelSettingsServices();
  const catalog = useVoiceCatalog();
  const selection = useVoiceSelection(catalog);
  const { mode, model, savedModel, savedMode, busy, failedLoad, message } = selection;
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
  const knownPair = catalog.ids.includes(liveModel) && catalog.toolIds.length > 0;
  const eligible =
    revision !== null &&
    (voicePair?.runtimeAvailable ?? (hasLiveVoiceRuntime() && hasLiveResponsesRuntime())) &&
    knownPair;
  const apiSelectable = catalog.fresh && eligible && catalog.connected;
  const saved = useCurrentVoicePairPreview(
    mode === savedMode && tool?.revision === revision ? tool?.restored : undefined,
    revision,
  );
  // A partial cache can omit either saved model. Add the proven pair to the
  // read-only view while fresh selection and Save still use the catalog alone.
  const preview = catalog.fresh || !saved ? undefined : restoredToolModel(saved);
  usePreviouslyReviewedVoicePair({
    revision,
    eligible:
      active &&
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
  const pair = selectOpenAiVoicePair({
    revision,
    fresh: apiSelectable,
    speechIds: catalog.ids,
    toolIds: catalog.toolIds,
    speechModel: mode === 'openai-api' && speechRevision === revision ? model : undefined,
    backendModel: tool?.revision === revision ? tool.model : undefined,
  });
  const apiDraft = mode === 'openai-api' || (revision !== null && tool?.revision === revision);
  const pairedSave = useOpenAiVoicePairSave({
    active: active && !failedLoad && !busy,
    pair,
    commonTools: voicePair?.commonTools,
    commit: voicePair?.commit,
    preferences: preferences?.revision === revision ? preferences.draft?.preferences : undefined,
    onStarted: selection.clearSaveMessage,
    onSaved: (value) => {
      selection.markPairSaved(value.speechModel);
      setReviewedTool({
        revision: value.accountRevision,
        model: value.backendModel,
      });
      if (featureSection) {
        setPrefs(undefined);
        setPreferencesRevision((previous) => previous + 1);
      }
      setCompletedReview({
        revision: value.accountRevision,
        backend: value.backendModel,
      });
    },
    onUnavailable: selection.markPairUnavailable,
  });
  const saveDisabled = busy || failedLoad || pairedSave.busy || (apiDraft && !pair);
  const draftDirty =
    (savedMode !== undefined && (mode !== savedMode || model !== savedModel)) ||
    (mode === 'openai-api' && hasVoicePairEdits(revision, tool, reviewedTool, preferences));
  const saving = pairedSave.busy || selection.saving;
  useEffect(() => {
    onFeatureBusy?.(draftDirty, saving);
  }, [draftDirty, saving, onFeatureBusy]);
  const saveLabel = t('modelSettings.confirmVoice');
  const requestSave = () =>
    saveDisabled ? undefined : apiDraft ? pairedSave.save() : selection.save();
  const featureCommit = useFeatureModelCommit(
    featureSection && active
      ? {
          label: saveLabel,
          testID: 'voice-settings-save',
          blocked: saveDisabled,
          busy: saving,
          reason: failedLoad
            ? t('modelSettings.voiceReadFailed')
            : apiDraft && !pair && !busy
              ? t('modelSettings.liveVoicePairRecovery')
              : null,
          onSave: requestSave,
          onCancel: () => {
            if (!savedMode || !savedModel) return;
            selection.choose(savedMode, savedModel);
            setTool(undefined);
            setSpeechRevision(undefined);
            setPrefs(undefined);
            setPreferencesRevision((previous) => previous + 1);
          },
        }
      : undefined,
  );
  const hasDock = useVoiceSettingsRouteSave({
    active: active && !featureCommit,
    label: saveLabel,
    disabled: saveDisabled,
    busy: busy || pairedSave.busy,
    onPress: requestSave,
  });
  const choose: ComponentProps<typeof VoiceModelChoices>['onChoose'] = (nextMode, id) => {
    if (nextMode === 'openai-api' && revision !== null) setSpeechRevision(revision);
    else if (nextMode === 'local') {
      setSpeechRevision(undefined);
      setTool(undefined);
    }
    selection.choose(nextMode, id);
  };
  const { apiOptions, choices, compactDetails, tools } = buildVoiceSettingsOptions({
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
      unavailable={selection.pairAwaitingActivation}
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
        inline: !featureCommit && !hasDock,
        disabled: saveDisabled,
        declined: pairedSave.declined,
        message: pairedSave.error || message,
        onSave: requestSave,
      }}
    />
  );
}
