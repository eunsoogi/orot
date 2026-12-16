import { useState, type ComponentProps } from 'react';
import { FeatureModelSelectors } from '../providers/selection/FeatureModelSelectors';
import { AppButton } from '../layout/AppButton';
import { t } from '../i18n';
import { OpenAiVoiceCatalogStatus } from './OpenAiVoiceCatalogStatus';
import { voiceToolModelTitle } from './OpenAiVoiceToolOptions';
import type { LiveResponsesBackend } from './liveResponsesSettingsIdentity';
import { voiceModels } from './voiceModels';
import type { FeatureSectionState } from '../providers/selection/FeatureSectionState';
import type { useVoiceCatalog } from './useVoiceCatalog';

type Mode = (typeof voiceModels)[number]['mode'];
const providers = [
  { id: 'local', label: 'Apple' },
  { id: 'openai-api', label: 'OpenAI API' },
];
type Picker = ComponentProps<typeof FeatureModelSelectors>;

export function FeatureVoiceModelPicker({
  section,
  catalog,
  mode,
  model,
  apiSelectable,
  busy,
  onChoose,
  tools,
}: {
  readonly section: FeatureSectionState;
  readonly catalog: ReturnType<typeof useVoiceCatalog>;
  readonly mode: Mode;
  readonly model: string;
  readonly apiSelectable: boolean;
  readonly busy: boolean;
  readonly onChoose: (mode: Mode, id: string) => void;
  readonly tools: {
    models: readonly LiveResponsesBackend[];
    selected?: LiveResponsesBackend;
    disabled: boolean;
    choose(model: LiveResponsesBackend): void;
  };
}) {
  const [filter, setFilter] = useState<string>();
  const selected = providers.find(item => item.id === (filter ?? mode));
  const allowed = (id: string) =>
    catalog.ids.includes(id) || (mode === 'openai-api' && model === id);
  const models: Picker['models'] = voiceModels
    .filter(
      item =>
        item.mode === selected?.id &&
        (item.mode === 'local' || allowed(item.id)),
    )
    .map(item => ({
      id: item.id,
      label: item.title,
      disabled: item.mode === 'openai-api' && !apiSelectable,
    }));
  const toolActive = selected?.id === 'openai-api' && mode === 'openai-api';
  const selectedTool = toolActive ? tools.selected : undefined;
  return (
    <FeatureModelSelectors
      testID="voice-feature-model"
      provider={selected}
      model={
        selected?.id === mode
          ? models.find(item => item.id === model)
          : undefined
      }
      providers={providers.filter(
        item =>
          item.id === 'local' || catalog.connected || mode === 'openai-api',
      )}
      models={models}
      onProvider={setFilter}
      onModel={id => {
        const choice = voiceModels.find(
          item => item.id === id && item.mode === selected?.id,
        );
        if (choice && (choice.mode === 'local' || apiSelectable))
          onChoose(choice.mode, id);
      }}
      active={section.active}
      onEngage={section.onEngage}
      disabled={busy || section.disabled}
      tool={{
        selected: selectedTool
          ? { id: selectedTool, label: voiceToolModelTitle(selectedTool) }
          : undefined,
        options: toolActive
          ? tools.models.map(id => ({ id, label: voiceToolModelTitle(id) }))
          : [],
        disabled: !toolActive || tools.disabled,
        onSelect: id => {
          const current = tools.models.find(candidate => candidate === id);
          if (toolActive && !tools.disabled && current) tools.choose(current);
        },
      }}
      catalogAction={
        selected?.id === 'openai-api' ? (
          <>
            {catalog.connected ? (
              <AppButton
                title={t('modelSettings.refreshProviderModels', {
                  provider: 'OpenAI API',
                })}
                size="compact"
                variant="text"
                disabled={catalog.busy}
                testID="voice-model-refresh"
                onPress={catalog.refresh}
              />
            ) : null}
            <OpenAiVoiceCatalogStatus catalog={catalog} />
          </>
        ) : null
      }
    />
  );
}
