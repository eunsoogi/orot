import { useState } from 'react';
import { Linking, Pressable, StyleSheet, View } from 'react-native';
import { AppText as Text } from '../layout/AppText';
import { appColors } from '../layout/appColors';
import { t } from '../i18n';
import {
  settingsInsetListSurface,
  settingsListColors,
} from './settingsListColors';
import { SettingsPermissionRow } from './SettingsPermissionRow';
import { appSpacing } from '../layout/appSpacing';
import { appRadii } from '../layout/appRadii';
import { appFontSizes } from '../layout/appTypography';

/** Real OS permission descriptions and the single link to iOS settings. */
export function SettingsPermissionList({
  disabled = false,
}: {
  readonly disabled?: boolean;
}) {
  const [settingsError, setSettingsError] = useState(false);
  function openSystemSettings() {
    setSettingsError(false);
    // Permission ownership stays with iOS; the app never presents pretend toggles.
    return Linking.openSettings().catch(() => setSettingsError(true));
  }

  return (
    <View style={styles.secondaryColumn}>
      <View
        style={settingsInsetListSurface}
        testID="settings-privacy-permissions"
      >
        <SettingsPermissionRow
          testID="privacy-microphone-information"
          summary={t('settings.permission.microphone')}
          title={t('settings.permission.microphoneTitle')}
        />
        <SettingsPermissionRow
          testID="privacy-speech-information"
          summary={t('settings.permission.speechRecognition')}
          title={t('settings.permission.speechRecognitionTitle')}
        />
        <SettingsPermissionRow
          detail={t('healthkit.commonObservations.localOnly')}
          testID="privacy-health-information"
          summary={t('settings.permission.healthData')}
          title={t('settings.healthPrivacy')}
        />
        <SettingsPermissionRow
          last
          detail={t('calendar.permissionExplanation')}
          testID="privacy-calendar-information"
          summary={t('settings.permission.calendar')}
          title={t('settings.calendarPrivacy')}
        />
      </View>
      <Pressable
        accessibilityState={{ disabled: disabled }}
        accessibilityRole="button"
        disabled={disabled}
        onPress={openSystemSettings}
        style={[styles.settingsAction, disabled && styles.disabledAction]}
        testID="privacy-open-system-settings"
      >
        <Text style={styles.settingsActionTitle}>
          {t('settings.openSystemSettings')}
        </Text>
        <Text accessibilityElementsHidden style={styles.chevron}>
          ›
        </Text>
      </Pressable>
      {settingsError ? (
        <Text
          accessibilityRole="alert"
          style={styles.error}
          testID="privacy-open-system-settings-error"
        >
          {t('settings.openSystemSettingsError')}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  secondaryColumn: { gap: appSpacing.md, minWidth: 0 },
  settingsAction: {
    alignItems: 'center',
    backgroundColor: settingsListColors.row,
    borderRadius: appRadii.lg,
    flexDirection: 'row',
    justifyContent: 'space-between',
    minHeight: 56,
    paddingHorizontal: appSpacing.lg,
  },
  disabledAction: { opacity: 0.45 },
  settingsActionTitle: {
    color: appColors.primaryText,
    fontSize: appFontSizes.callout,
    fontWeight: '600',
  },
  chevron: {
    color: appColors.primaryText,
    fontSize: appFontSizes.sectionLarge,
    marginLeft: appSpacing.md,
  },
  error: { color: appColors.danger, fontSize: appFontSizes.subhead },
});
