import { View, Switch } from 'react-native';
import { AppText } from '../../layout/AppText';
import { t } from '../../i18n';
import type { SettingsSearchChoices } from './settingsSearchGrants';

/** A switch changes the draft only. Each recipient owns its own decision. */
export function SettingsConsentSwitch({
  name,
  copy,
  value,
  onChange,
  disabled,
}: {
  name: keyof SettingsSearchChoices | 'mealRecords';
  copy: string;
  value: boolean;
  onChange: (checked: boolean) => void;
  disabled: boolean;
}) {
  return (
    <View>
      <AppText>{copy}</AppText>
      <Switch
        value={value}
        onValueChange={checked => {
          if (!disabled) onChange(checked);
        }}
        accessibilityLabel={copy}
        disabled={disabled}
        testID={`settings-consent-${name}`}
      />
    </View>
  );
}

/** Search opt-ins start off and identify destinations separately from the text model. */
export function SettingsSearchConsentChoices({
  value,
  onChange,
  webRecipient,
  disabled,
}: {
  value: SettingsSearchChoices;
  onChange: (value: SettingsSearchChoices) => void;
  webRecipient?: string;
  disabled: boolean;
}) {
  const row = (key: keyof SettingsSearchChoices, copy: string) => (
    <SettingsConsentSwitch
      name={key}
      copy={copy}
      value={value[key]}
      onChange={checked => onChange({ ...value, [key]: checked })}
      disabled={disabled}
    />
  );
  return (
    <View testID="settings-search-consent-choices">
      {webRecipient
        ? row('web', t('modelSettings.consentWeb', { recipient: webRecipient }))
        : null}
      {row('medical', t('modelSettings.consentMedical'))}
    </View>
  );
}
