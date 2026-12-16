import type { ComponentProps, ReactNode } from 'react';
import { View } from 'react-native';
import type { FeatureSectionState } from '../providers/selection/FeatureSectionState';
import { UnavailableLiveVoicePreferences } from './LiveVoiceCatalogSelect';
import { FeatureVoiceModelPicker } from './FeatureVoiceModelPicker';
import { VoiceModelGroups } from './VoiceModelGroups';
import { VoiceSettingsSaveSection } from './VoiceSettingsSaveSection';

export function VoiceSettingsPresentation({
  section,
  active,
  overlay,
  compact,
  compactDetails,
  legacy,
  save,
}: {
  readonly section?: FeatureSectionState;
  readonly active: boolean;
  readonly overlay: ReactNode;
  readonly compact: Omit<
    ComponentProps<typeof FeatureVoiceModelPicker>,
    'section'
  >;
  readonly compactDetails: ReactNode;
  readonly legacy: ComponentProps<typeof VoiceModelGroups>;
  readonly save: ComponentProps<typeof VoiceSettingsSaveSection>;
}) {
  return (
    <View testID="voice-settings-panel">
      {active ? overlay : null}
      {section ? (
        <FeatureVoiceModelPicker
          {...compact}
          section={section}
          details={
            (compact.mode === 'openai-api' && compactDetails) || (
              <UnavailableLiveVoicePreferences />
            )
          }
        />
      ) : (
        <VoiceModelGroups {...legacy} />
      )}
      {active ? <VoiceSettingsSaveSection {...save} /> : null}
    </View>
  );
}
