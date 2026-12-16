import type { ComponentProps, ReactNode } from 'react';
import { View } from 'react-native';
import { t } from '../i18n';
import { AppText as Text } from '../layout/AppText';
import type { FeatureSectionState } from '../providers/selection/FeatureSectionState';
import { FeatureVoiceModelPicker } from './FeatureVoiceModelPicker';
import { VoiceModelGroups } from './VoiceModelGroups';
import { providerSettingsStyles as shared } from '../layout/providerSettingsPresentation';
import { VoiceSettingsSaveSection } from './VoiceSettingsSaveSection';

export function VoiceSettingsPresentation({
  section,
  active,
  unavailable,
  overlay,
  compact,
  compactDetails,
  legacy,
  save,
}: {
  readonly section?: FeatureSectionState;
  readonly active: boolean;
  readonly unavailable: boolean;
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
      {unavailable ? (
        <View style={shared.catalogContent}>
          <Text accessibilityRole="alert">
            {t('modelSettings.liveVoicePairRecovery')}
          </Text>
        </View>
      ) : null}
      {active ? overlay : null}
      {section ? (
        <FeatureVoiceModelPicker
          {...compact}
          section={section}
          details={compact.mode === 'openai-api' ? compactDetails : null}
        />
      ) : (
        <VoiceModelGroups {...legacy} />
      )}
      {active ? <VoiceSettingsSaveSection {...save} /> : null}
    </View>
  );
}
