import type { ComponentProps } from 'react';
import { VoiceModelChoices } from './VoiceModelChoices';
import { OpenAiVoicePairForm } from './OpenAiVoicePairForm';
import { SavedLiveVoicePreferences } from './SavedLiveVoicePreferences';
import { VoicePairPreferences } from './VoicePairPreferences';
import { LiveToolsConsentStatus } from './LiveToolsConsentStatus';
import { OpenAiVoiceToolOptions } from './OpenAiVoiceToolOptions';
import type { useVoiceCatalog } from './useVoiceCatalog';
import type { useOpenAiVoicePairSave } from './useOpenAiVoicePairSave';
import type {
  LiveVoicePreferencesDraft,
  LiveVoicePreferencesPanel,
} from './LiveVoicePreferencesPanel';
import type { useCurrentVoicePairPreview } from './usePreviouslyReviewedVoicePair';
import type { LiveResponsesBackend } from './liveResponsesSettingsIdentity';

type Selection = {
  model: string;
  apiSelectable: boolean;
  knownPair: boolean;
  active: boolean;
  failedLoad: boolean;
  busy: boolean;
  preview?: LiveResponsesBackend;
  speechRevision?: number;
};
type Pair = {
  catalog: ReturnType<typeof useVoiceCatalog>;
  saved: ReturnType<typeof useCurrentVoicePairPreview>;
  livePreferences?: ComponentProps<typeof LiveVoicePreferencesPanel>;
  readonly preferencesRevision?: number;
  canEditPreferences: boolean;
  savedPreferencesEditable: boolean;
  pairedSave: ReturnType<typeof useOpenAiVoicePairSave>;
  saveDisabled: boolean;
  completedReview?: ComponentProps<
    typeof LiveToolsConsentStatus
  >['completedReview'];
  tool?: { revision: number; model: LiveResponsesBackend };
  setPrefs: (value: {
    revision: number;
    draft: LiveVoicePreferencesDraft | null;
  }) => void;
  setTool: (value: { revision: number; model: LiveResponsesBackend }) => void;
  requestSave: () => void;
  choose: ComponentProps<typeof VoiceModelChoices>['onChoose'];
  compact: boolean;
};
export function buildVoiceSettingsOptions({
  selection,
  pair,
}: {
  selection: Selection;
  pair: Pair;
}) {
  const {
    model,
    apiSelectable,
    knownPair,
    active,
    failedLoad,
    busy,
    preview,
    speechRevision,
  } = selection;
  const {
    catalog,
    saved,
    livePreferences,
    canEditPreferences,
    savedPreferencesEditable,
    preferencesRevision,
    pairedSave,
    saveDisabled,
    completedReview,
    tool,
    setPrefs,
    setTool,
    requestSave,
    choose,
    compact,
  } = pair;
  const revision = catalog.revision;
  const choices = (connection: 'local' | 'openai-api') => (
    <VoiceModelChoices
      mode={connection}
      catalogIds={catalog.ids}
      showSavedLive={preview !== undefined}
      model={model}
      speechSelected={speechRevision === revision}
      busy={busy || pairedSave.busy || failedLoad}
      apiSelectable={apiSelectable}
      onChoose={choose}
    />
  );
  const showApi =
    active && catalog.connected && (knownPair || preview !== undefined);
  const preferences =
    revision === null ? null : (
      <VoicePairPreferences
        revision={revision}
        saveRevision={preferencesRevision}
        saved={saved}
        editable={
          savedPreferencesEditable ||
          (apiSelectable && !!(livePreferences || canEditPreferences))
        }
        committedEpoch={
          savedPreferencesEditable ? saved?.credentialEpoch : undefined
        }
        cached={!catalog.fresh}
        featureRows={compact}
        busy={busy || pairedSave.busy}
        override={livePreferences}
        status={
          <LiveToolsConsentStatus
            revision={revision}
            completedReview={completedReview}
            unavailableOffline={!catalog.fresh}
            showReview={!compact}
            reviewDisabled={saveDisabled}
            onReview={requestSave}
          />
        }
        onDraftChange={draft => setPrefs({ revision, draft })}
      />
    );
  const tools = {
    models:
      preview && !catalog.toolIds.includes(preview)
        ? [...catalog.toolIds, preview]
        : catalog.toolIds,
    selected: tool?.revision === revision ? tool.model : undefined,
    disabled: busy || failedLoad || pairedSave.busy || !apiSelectable,
    choose(value: LiveResponsesBackend) {
      if (revision !== null && apiSelectable && catalog.toolIds.includes(value))
        setTool({ revision, model: value });
    },
  };
  const apiOptions = (
    <OpenAiVoicePairForm
      visible={showApi}
      speech={choices('openai-api')}
      preferences={preferences}
      tools={<OpenAiVoiceToolOptions {...tools} />}
    />
  );
  return {
    choices,
    apiOptions,
    compactDetails:
      showApi || savedPreferencesEditable ? (
        preferences
      ) : compact && catalog.connected && saved ? (
        <SavedLiveVoicePreferences settings={saved} featureRows />
      ) : null,
    tools,
  };
}
