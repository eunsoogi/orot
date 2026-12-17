import { selectOpenAiVoicePair } from './reviewOpenAiVoicePair';
import type { useVoiceCatalog } from './useVoiceCatalog';
import type { useVoiceSelection } from './useVoiceSelection';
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

/** Stage the visible legacy speech for a new explicit tool selection only. A
 * previously interrupted pair must reselect speech. Fresh catalog membership
 * and the existing consent review still own every new paired write. */
export function resolveVoiceFeatureDraft(
  selection: Pick<
    ReturnType<typeof useVoiceSelection>,
    'mode' | 'model' | 'savedMode' | 'savedModel' | 'pairAwaitingActivation'
  >,
  catalog: Pick<
    ReturnType<typeof useVoiceCatalog>,
    'revision' | 'ids' | 'toolIds'
  >,
  apiSelectable: boolean,
  speechRevision: number | undefined,
  tool?: ReviewedVoiceTool & { restored?: object },
  reviewedTool?: ReviewedVoiceTool,
  preferences?: { revision: number; draft: LiveVoicePreferencesDraft | null },
) {
  const { mode, model, savedMode, savedModel, pairAwaitingActivation } =
    selection;
  const { revision, ids, toolIds } = catalog;
  const currentTool =
    revision !== null && tool?.revision === revision ? tool : undefined;
  const savedSpeech =
    !pairAwaitingActivation &&
    savedMode === mode &&
    savedModel === model &&
    currentTool !== undefined &&
    !currentTool.restored;
  const speechReady =
    mode === 'openai-api' && (speechRevision === revision || savedSpeech);
  const pair = selectOpenAiVoicePair({
    revision,
    fresh: apiSelectable,
    speechIds: ids,
    toolIds,
    speechModel: speechReady ? model : undefined,
    backendModel: currentTool?.model,
  });
  const apiDraft = mode === 'openai-api' || currentTool !== undefined;
  const draftDirty =
    (savedMode !== undefined && (mode !== savedMode || model !== savedModel)) ||
    (mode === 'openai-api' &&
      hasVoicePairEdits(revision, tool, reviewedTool, preferences));
  const blockedField: 'speech' | 'tool' | undefined =
    apiSelectable && apiDraft && !pair
      ? speechReady && ids.includes(model)
        ? 'tool'
        : 'speech'
      : undefined;
  return { pair, apiDraft, draftDirty, blockedField };
}
