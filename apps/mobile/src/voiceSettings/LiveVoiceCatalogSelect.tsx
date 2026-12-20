import { t } from '../i18n';
import { providerCatalogContentInset } from '../layout/providerSettingsPresentation';
import { StyleSheet, View } from 'react-native';
import { AppSymbol } from '../layout/AppSymbol';
import { AppText as Text } from '../layout/AppText';
import { appColors } from '../layout/appColors';
import { appSpacing } from '../layout/appSpacing';
import { FeatureModelSelectorRow } from '../providers/selection/FeatureModelSelectorRow';
import { appRadii } from '../layout/appRadii';
import { compactSelectRowStyle } from '../layout/CompactSelectOption';
import { SystemSelectionMenu } from '../layout/GlassIconButton';

export function LiveVoiceCatalogSelect<Key extends string>({
  label,
  options,
  value,
  fallbackValueLabel,
  busy,
  onSelect,
  testID,
  featureRows,
  last,
}: {
  readonly label: string;
  readonly options: readonly (readonly [Key, string])[];
  readonly value?: Key;
  readonly fallbackValueLabel?: string;
  readonly busy: boolean;
  readonly onSelect: (value: Key) => void;
  readonly testID: string;
  readonly featureRows?: boolean;
  readonly last?: boolean;
}) {
  const selected =
    options.find(([id]) => id === value)?.[1] ??
    fallbackValueLabel ??
    t(
      featureRows && !options.length
        ? 'modelSettings.featureNotSelected'
        : 'modelSettings.liveVoiceUnselected',
    );
  const choices = options.map(([id, name]) => ({ id, label: name }));
  const select = (id: string) => {
    const option = options.find(([candidate]) => candidate === id);
    if (option) onSelect(option[0]);
  };
  if (featureRows)
    return (
      <FeatureModelSelectorRow
        testID={testID}
        label={label}
        value={selected}
        selected={value}
        choices={choices}
        disabled={busy}
        onSelect={select}
        last={last}
      />
    );
  return (
    <View style={styles.box}>
      <SystemSelectionMenu
        testID={testID}
        label={label}
        value={selected}
        selected={value}
        choices={choices}
        disabled={busy}
        onSelect={select}
      >
        <View style={[compactSelectRowStyle, styles.inset]}>
          <Text style={styles.value}>{label}</Text>
          <Text style={styles.current}>{selected}</Text>
          <AppSymbol
            name="chevron.down"
            size={12}
            color={appColors.secondary}
          />
        </View>
      </SystemSelectionMenu>
    </View>
  );
}

const ignoreSelection = () => {};

/** Leave both controls in the shared card; no provider choices are invented. */
export function UnavailableLiveVoicePreferences() {
  return (
    <View testID="live-voice-preferences">
      <LiveVoiceCatalogSelect
        label={t('modelSettings.liveVoiceLanguage')}
        testID="live-voice-language"
        featureRows
        options={[]}
        busy
        onSelect={ignoreSelection}
      />
      <LiveVoiceCatalogSelect
        label={t('modelSettings.liveVoiceName')}
        testID="live-voice-voice"
        featureRows
        last
        options={[]}
        busy
        onSelect={ignoreSelection}
      />
    </View>
  );
}

const liveVoiceSelectBoxInset = 6;

// The legacy Voice screen retains its own inset; Feature Models already owns one card.
export const legacyVoicePreferenceGroup = {
  gap: appSpacing.sm,
  paddingHorizontal: liveVoiceSelectBoxInset,
  paddingBottom: appSpacing.sm,
};

const styles = StyleSheet.create({
  box: { borderRadius: appRadii.md, backgroundColor: appColors.background },
  inset: {
    paddingHorizontal: providerCatalogContentInset - liveVoiceSelectBoxInset,
  },
  value: { flex: 1, color: appColors.text },
  current: { flexShrink: 1, color: appColors.secondary },
});
