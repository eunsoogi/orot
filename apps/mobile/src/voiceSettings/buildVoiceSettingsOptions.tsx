import type { ComponentProps } from 'react';
import { VoiceModelChoices } from './VoiceModelChoices';
import { OpenAiVoicePairForm } from './OpenAiVoicePairForm';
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
  eligible: boolean;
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
    eligible,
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
  const apiOptions = (
    <OpenAiVoicePairForm
      visible={
        active && catalog.connected && (knownPair || preview !== undefined)
      }
      speech={compact ? null : choices('openai-api')}
      preferences={
        revision === null ? null : (
          <VoicePairPreferences
            revision={revision}
            saveRevision={preferencesRevision}
            saved={saved}
            editable={
              apiSelectable && !!(livePreferences || canEditPreferences)
            }
            cached={!catalog.fresh}
            busy={busy || pairedSave.busy}
            override={livePreferences}
            status={
              <LiveToolsConsentStatus
                revision={revision}
                completedReview={completedReview}
                unavailableOffline={!catalog.fresh}
                reviewDisabled={saveDisabled}
                onReview={requestSave}
              />
            }
            onDraftChange={draft => setPrefs({ revision, draft })}
          />
        )
      }
      tools={
        <OpenAiVoiceToolOptions
          models={
            preview && !catalog.toolIds.includes(preview)
              ? [...catalog.toolIds, preview]
              : catalog.toolIds
          }
          selected={tool?.revision === revision ? tool.model : undefined}
          disabled={
            busy || failedLoad || pairedSave.busy || !catalog.fresh || !eligible
          }
          choose={value => {
            if (revision !== null) setTool({ revision, model: value });
          }}
        />
      }
    />
  );
  return { choices, apiOptions };
}
