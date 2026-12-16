import { useEffect } from 'react';
import { AccessibilityInfo, Platform, View } from 'react-native';
import { t } from '../i18n';
import { AppButton as Button } from '../layout/AppButton';
import { AppText as Text } from '../layout/AppText';
import { providerSettingsStyles as styles } from '../layout/providerSettingsPresentation';

/** Save, its declined-review line and its status, in that reading order. */
export function VoiceSettingsSaveSection({
  label,
  inline,
  disabled,
  declined,
  message,
  onSave,
}: {
  readonly label: string;
  /** False while the route dock owns the Save action. */
  readonly inline: boolean;
  readonly disabled: boolean;
  readonly declined: boolean;
  readonly message: string;
  readonly onSave: () => void;
}) {
  useEffect(() => {
    // iOS does not implement accessibilityLiveRegion; announce once.
    if (declined && Platform.OS === 'ios')
      AccessibilityInfo.announceForAccessibility(
        t('modelSettings.voicePairReviewDeclined'),
      );
  }, [declined]);
  if (!inline && !declined && !message) return null;
  return (
    <View style={styles.section}>
      {inline ? (
        <Button
          title={label}
          testID="voice-settings-save"
          disabled={disabled}
          onPress={onSave}
        />
      ) : null}
      {declined ? (
        <Text accessibilityRole="text" testID="voice-pair-review-declined">
          {t('modelSettings.voicePairReviewDeclined')}
        </Text>
      ) : null}
      {message ? (
        <View style={styles.catalogContent}>
          <Text accessibilityRole="alert">{message}</Text>
        </View>
      ) : null}
    </View>
  );
}
