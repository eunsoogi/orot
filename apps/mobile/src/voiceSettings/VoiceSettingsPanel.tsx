import { t } from '../i18n';
import { View } from 'react-native';
import { useState, type ComponentProps } from 'react';
import { AppText as Text } from '../layout/AppText';
import { useVoiceSettingsRouteSave } from './useVoiceSettingsRouteSave';
import { useVoiceCatalog } from './useVoiceCatalog';
import { useVoiceSelection } from './useVoiceSelection';
import {
  hasLiveResponsesRuntime,
  hasLiveVoiceRuntime,
} from './voiceRuntimeCapability';
import { liveModel } from './liveVoicePreferences';
import { useModelSettingsServices } from '../agent/execution/ModelSettingsServices';
import { voiceSettingsStore } from './voiceSettingsStore';
import { voiceModels } from './voiceModels';
import { VoiceModelOption } from './VoiceModelOption';
import { VoiceModelGroups } from './VoiceModelGroups';
import { OpenAiVoiceToolOptions } from './OpenAiVoiceToolOptions';
import { OpenAiVoicePairForm } from './OpenAiVoicePairForm';
import { LiveVoicePreferencesPanel } from './LiveVoicePreferencesPanel';
import type { LiveVoicePreferencesDraft } from './LiveVoicePreferencesPanel';
import type { LiveResponsesBackend } from './liveResponsesSettingsIdentity';
import { selectOpenAiVoicePair } from './reviewOpenAiVoicePair';
import {
  useCurrentVoicePairPreview,
  usePreviouslyReviewedVoicePair,
} from './usePreviouslyReviewedVoicePair';
import { VoicePairPreferences } from './VoicePairPreferences';
import {
  restoredToolModel,
  type RestorableLiveResponsesSettings,
} from './liveResponsesSettingsState';
import { useOpenAiVoicePairSave } from './useOpenAiVoicePairSave';
import { LiveToolsConsentStatus } from './LiveToolsConsentStatus';
import { VoiceSettingsSaveSection } from './VoiceSettingsSaveSection';
/** Local and API providers are sibling sections; a hidden tab must not own navigation actions. */
export function VoiceSettingsPanel({
  onOpenAccounts,
  active = true,
  livePreferences,
}: {
  readonly onOpenAccounts?: () => void;
  readonly active?: boolean;
  readonly livePreferences?: ComponentProps<typeof LiveVoicePreferencesPanel>;
}) {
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
  );
  // A partial cache can omit either saved model. Add the proven pair to the
  // read-only view while fresh selection and Save still use the catalog alone.
  const preview =
    catalog.fresh || !saved ? undefined : restoredToolModel(saved);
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
    hasDraft: speechRevision === revision || tool?.revision === revision,
    freshToolModels: catalog.fresh ? catalog.toolIds : null,
    restore: (owner, restored) => {
      setSpeechRevision(owner);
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
    speechModel:
      mode === 'openai-api' && speechRevision === revision ? model : undefined,
    backendModel: tool?.revision === revision ? tool.model : undefined,
  });
  const apiDraft =
    mode === 'openai-api' || (revision !== null && tool?.revision === revision);
  const pairedSave = useOpenAiVoicePairSave({
    active: active && !failedLoad && !busy,
    pair,
    commonTools: voicePair?.commonTools,
    commit: voicePair?.commit,
    preferences:
      preferences?.revision === revision
        ? preferences.draft?.preferences
        : undefined,
    onSaved: value => selection.markPairSaved(value.speechModel),
    onUnavailable: selection.markPairUnavailable,
  });
  const saveDisabled =
    busy || failedLoad || pairedSave.busy || (apiDraft && !pair);
  const saveLabel = t('modelSettings.confirmVoice');
  const requestSave = () => {
    if (!saveDisabled) {
      if (apiDraft) pairedSave.save();
      else selection.save();
    }
  };
  const hasDock = useVoiceSettingsRouteSave({
    active,
    label: saveLabel,
    disabled: saveDisabled,
    busy: busy || pairedSave.busy,
    onPress: requestSave,
  });
  const choices = (connection: 'local' | 'openai-api') =>
    voiceModels
      .filter(
        item =>
          item.mode === connection &&
          (item.mode === 'local' ||
            catalog.ids.includes(item.id) ||
            (preview && item.id === liveModel)),
      )
      .map(item => (
        <VoiceModelOption
          key={item.id}
          item={item}
          selected={
            model === item.id &&
            (item.mode === 'local' || speechRevision === revision)
          }
          disabled={
            busy ||
            pairedSave.busy ||
            failedLoad ||
            (item.mode === 'openai-api' && !apiSelectable)
          }
          onPress={() => {
            if (item.mode === 'openai-api' && revision !== null)
              setSpeechRevision(revision);
            else if (item.mode === 'local') {
              setSpeechRevision(undefined);
              setTool(undefined);
            }
            selection.choose(item.mode, item.id);
          }}
        />
      ));
  const apiOptions = (
    <OpenAiVoicePairForm
      visible={
        active && catalog.connected && (knownPair || preview !== undefined)
      }
      speech={choices('openai-api')}
      preferences={
        revision === null ? null : (
          <VoicePairPreferences
            revision={revision}
            saved={saved}
            editable={
              apiSelectable &&
              !!(livePreferences || voice === voiceSettingsStore)
            }
            cached={!catalog.fresh}
            busy={busy || pairedSave.busy}
            override={livePreferences}
            status={
              <LiveToolsConsentStatus
                revision={revision}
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
  return (
    <View testID="voice-settings-panel">
      {selection.pairAwaitingActivation ? (
        <Text accessibilityRole="alert">
          {t('modelSettings.liveVoicePairRecovery')}
        </Text>
      ) : null}
      {active ? pairedSave.disclosureSheet : null}
      <VoiceModelGroups
        api={apiOptions}
        catalog={catalog}
        onOpenAccounts={onOpenAccounts}
        apiFirst={savedMode === 'openai-api'}
        local={choices('local')}
      />
      {active ? (
        <VoiceSettingsSaveSection
          label={saveLabel}
          inline={!hasDock}
          disabled={saveDisabled}
          declined={pairedSave.declined}
          message={pairedSave.error || message}
          onSave={requestSave}
        />
      ) : null}
    </View>
  );
}
