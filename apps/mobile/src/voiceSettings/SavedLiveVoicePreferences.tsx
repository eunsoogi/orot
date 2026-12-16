import { View } from 'react-native';
import { t } from '../i18n';
import {
  LiveVoiceCatalogSelect,
  legacyVoicePreferenceGroup,
  UnavailableLiveVoicePreferences,
} from './LiveVoiceCatalogSelect';
import { voiceLabel } from './LiveVoicePreferencesPanel';
import { liveVoiceCatalog } from './liveVoicePreferences';
import type { RestorableLiveResponsesSettings } from './liveResponsesSettingsState';

/** Present only the committed pair's values, never a legacy fallback or an editable draft. */
export function SavedLiveVoicePreferences({
  settings,
  featureRows,
}: {
  readonly featureRows?: boolean;
  readonly settings?: RestorableLiveResponsesSettings;
}) {
  if (!settings?.current() || !settings.savedPreferences)
    return featureRows ? <UnavailableLiveVoicePreferences /> : null;
  const { language, voice } = settings.savedPreferences;
  const group = liveVoiceCatalog.find(([id]) => id === language);
  const languageLabel = group
    ? t(group[1])
    : t('modelSettings.liveVoiceLanguageAutomatic');
  return (
    <View
      style={featureRows ? undefined : legacyVoicePreferenceGroup}
      testID="live-voice-preferences"
    >
      <LiveVoiceCatalogSelect
        label={t('modelSettings.liveVoiceLanguage')}
        testID="live-voice-language"
        featureRows={featureRows}
        options={[[language, languageLabel]]}
        value={language}
        busy
        onSelect={noop}
      />
      <LiveVoiceCatalogSelect
        label={t('modelSettings.liveVoiceName')}
        testID="live-voice-voice"
        featureRows={featureRows}
        last
        options={[[voice, voiceLabel(voice)]]}
        value={voice}
        busy
        onSelect={noop}
      />
    </View>
  );
}

const noop = () => {};
