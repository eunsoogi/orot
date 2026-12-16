import { t } from '../i18n';
import { ProviderModelChoiceRow } from '../providers/selection/ProviderModelChoiceRow';
import { savedChatGPTModelLabel } from '../providers/selection/knownChatGPTModelLabel';
import type { LiveResponsesBackend } from './liveResponsesSettingsIdentity';

export function voiceToolModelTitle(model: LiveResponsesBackend): string {
  return savedChatGPTModelLabel(model) ?? t('modelSettings.modelNameUnknown');
}

/** Share Conversation's title and ID presentation without changing Voice eligibility. */
export function OpenAiVoiceToolOptions({
  models,
  selected,
  disabled,
  choose,
}: {
  models: readonly LiveResponsesBackend[];
  selected: LiveResponsesBackend | undefined;
  disabled: boolean;
  choose: (model: LiveResponsesBackend) => void;
}) {
  return (
    <>
      {models.map(model => {
        const title = voiceToolModelTitle(model);
        return (
          <ProviderModelChoiceRow
            key={model}
            testID={`voice-tool-model-${model}`}
            title={title}
            detail={title === model ? undefined : model}
            icon="wrench.and.screwdriver"
            selected={selected === model}
            disabled={disabled}
            onPress={() => choose(model)}
          />
        );
      })}
    </>
  );
}
