import { View, Switch } from 'react-native';
import { AppText } from '../../layout/AppText';
import { t } from '../../i18n';
import type { SettingsModelChoices } from './settingsSearchGrants';

/** Search opt-ins start off and identify destinations separately from the text model. */
export function SettingsSearchConsentChoices({
  value,
  onChange,
  webRecipient,
  mealRecordsOnly = false,
  disabled,
}: {
  value: SettingsModelChoices;
  onChange: (value: SettingsModelChoices) => void;
  webRecipient?: string;
  mealRecordsOnly?: boolean;
  disabled: boolean;
}) {
  const row = (key: keyof SettingsModelChoices, copy: string) => (
    <View key={key}>
      <AppText>{copy}</AppText>
      <Switch
        value={value[key] === true}
        onValueChange={checked => {
          if (!disabled) onChange({ ...value, [key]: checked });
        }}
        accessibilityLabel={copy}
        disabled={disabled}
        testID={`settings-consent-${key}`}
      />
    </View>
  );
  // The unified Settings sheet owns search. Only the optional model row is
  // editable here, and changing the switch alone grants nothing.
  if (mealRecordsOnly)
    return row('mealRecords', t('modelSettings.consentMealRecords'));
  return (
    <View testID="settings-search-consent-choices">
      {webRecipient
        ? row('web', t('modelSettings.consentWeb', { recipient: webRecipient }))
        : null}
      {row('medical', t('modelSettings.consentMedical'))}
    </View>
  );
}
