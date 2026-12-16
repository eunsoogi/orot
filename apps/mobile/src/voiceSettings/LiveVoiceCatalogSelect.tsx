import { t } from '../i18n';
import { providerCatalogContentInset } from '../layout/providerSettingsPresentation';
import { StyleSheet, View } from 'react-native';
import { AppSymbol } from '../layout/AppSymbol';
import { AppText as Text } from '../layout/AppText';
import { appColors } from '../layout/appColors';
import { appRadii } from '../layout/appRadii';
import { compactSelectRowStyle } from '../layout/CompactSelectOption';
import { SystemSelectionMenu } from '../layout/GlassIconButton';

export function LiveVoiceCatalogSelect<Key extends string>({
  label,
  options,
  value,
  busy,
  onSelect,
  testID,
}: {
  readonly label: string;
  readonly options: readonly (readonly [Key, string])[];
  readonly value?: Key;
  readonly busy: boolean;
  readonly onSelect: (value: Key) => void;
  readonly testID: string;
}) {
  const selected =
    options.find(([id]) => id === value)?.[1] ??
    t('modelSettings.liveVoiceUnselected');
  return (
    <View style={styles.box}>
      <SystemSelectionMenu
        testID={testID}
        label={label}
        value={selected}
        selected={value}
        choices={options.map(([id, name]) => ({ id, label: name }))}
        disabled={busy}
        onSelect={id => {
          const option = options.find(([candidate]) => candidate === id);
          if (option) onSelect(option[0]);
        }}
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

export const liveVoiceSelectBoxInset = 6;

const styles = StyleSheet.create({
  box: { borderRadius: appRadii.md, backgroundColor: appColors.background },
  inset: {
    paddingHorizontal: providerCatalogContentInset - liveVoiceSelectBoxInset,
  },
  value: { flex: 1, color: appColors.text },
  current: { flexShrink: 1, color: appColors.secondary },
});
