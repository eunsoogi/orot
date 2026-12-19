import { StyleSheet, Switch, View } from 'react-native';
import { t } from '../../i18n';
import { AppText } from '../../layout/AppText';
import { appColors } from '../../layout/appColors';
import { appRadii } from '../../layout/appRadii';
import { appSpacing } from '../../layout/appSpacing';
import { appFontSizes } from '../../layout/appTypography';

/**
 * Optional choice on the unified external-transmission sheet for user-selected PDF/TXT transfer (`conversation_selected_file`).
 * Kept distinct from `conversation_direct_photo` so users can grant or revoke file transfer independently.
 */
export function SettingsSelectedFileConsentChoice({
  recipient,
  model,
  value,
  onChange,
  disabled,
}: {
  readonly recipient: string;
  readonly model: string;
  readonly value: boolean;
  readonly onChange: (checked: boolean) => void;
  readonly disabled: boolean;
}) {
  const label = t('ragConversation.file.settingsConsentLabel', { recipient });
  return (
    <View style={styles.container} testID="settings-selected-file-consent">
      <View style={styles.copy}>
        <AppText style={styles.label}>{label}</AppText>
        <AppText style={styles.hint}>
          {t('ragConversation.file.settingsConsentDisclosure', {
            recipient,
            model,
          })}
        </AppText>
      </View>
      <Switch
        value={value}
        onValueChange={checked => {
          if (!disabled) onChange(checked);
        }}
        accessibilityLabel={label}
        disabled={disabled}
        testID="settings-consent-selected-file"
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: appSpacing.md,
    minHeight: 44,
    padding: appSpacing.md,
    borderRadius: appRadii.control,
    backgroundColor: appColors.surface,
  },
  copy: { flex: 1, gap: appSpacing.xs },
  label: { color: appColors.text, fontSize: appFontSizes.body },
  hint: { color: appColors.secondary, fontSize: appFontSizes.footnote },
});
