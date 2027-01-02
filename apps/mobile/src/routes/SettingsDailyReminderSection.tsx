import { SettingsInformationButton } from './SettingsInformationButton';
import { SettingsNotificationDivider } from './SettingsNotificationDivider';
import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { SettingsNotificationToggleRow } from './SettingsNotificationToggleRow';
import type { DailyReminderPreference } from '../dailyReminders/nativeDailyReminder';
import {
  dailyReminderPickerDate,
  formatDailyReminderTime,
} from '../dailyReminders/dailyReminderPresentation';
import { useDailyReminderSettings } from '../dailyReminders/useDailyReminderSettings';
import { usePreserveMeasuredModalPresenter } from '../layout/useRailPreservingModal';
import { AppText as Text } from '../layout/AppText';
import { appColors } from '../layout/appColors';
import { t } from '../i18n';
import { SettingsDailyReminderStatus } from './SettingsDailyReminderStatus';
import { SettingsDailyReminderTimePicker } from './SettingsDailyReminderTimePicker';
import { appSpacing } from '../layout/appSpacing';
import { appFontSizes } from '../layout/appTypography';
import { appRadii } from '../layout/appRadii';

/** Connect reminder opt-in to native scheduling and the existing time picker. */
export function SettingsDailyReminderSection() {
  const { refresh, save, state } = useDailyReminderSettings();
  const preference = state.pendingPreference ?? state.preference;
  const preservePresenter = usePreserveMeasuredModalPresenter();
  const [fullWindow, setFullWindow] = useState(false);
  const [pickerVisible, setPickerVisible] = useState(false);
  const [pickerValue, setPickerValue] = useState(() => new Date());
  const [enableAfterPicker, setEnableAfterPicker] = useState(false);
  const isBusy = state.loading || state.loadError || state.saving;

  function openPicker(enableWhenConfirmed = false) {
    setFullWindow(preservePresenter);
    setPickerValue(dailyReminderPickerDate(preference));
    setEnableAfterPicker(enableWhenConfirmed);
    setPickerVisible(true);
  }

  function closePicker() {
    setEnableAfterPicker(false);
    setPickerVisible(false);
  }

  function confirmPicker() {
    const next: DailyReminderPreference = {
      enabled: enableAfterPicker || preference?.enabled === true,
      hour: pickerValue.getHours(),
      minute: pickerValue.getMinutes(),
    };
    closePicker();
    save(next);
  }

  function toggleReminder(enabled: boolean) {
    if (enabled && preference == null) {
      // A time is not persisted until the person confirms it in the picker.
      openPicker(true);
      return;
    }
    if (preference == null) return;
    save({ ...preference, enabled });
  }

  function retry() {
    if (state.pendingPreference != null) {
      save(state.pendingPreference);
    } else if (state.preference?.enabled) {
      save(state.preference);
    } else {
      refresh();
    }
  }

  return (
    <View style={styles.section} testID="settings-section-daily-reminders">
      <View style={styles.sectionHeading}>
        <Text accessibilityRole="header" style={styles.sectionTitle}>
          {t('settings.dailyReminder.title')}
        </Text>
        <SettingsInformationButton
          title={t('settings.dailyReminder.title')}
          message={[
            t('settings.dailyReminder.description'),
            t('settings.dailyReminder.deliveryNote'),
          ].join('\n\n')}
          testID="settings-daily-reminder-info"
        />
      </View>
      <View style={styles.card} testID="settings-daily-reminder-card">
        <SettingsNotificationToggleRow
          testID="settings-daily-reminder"
          label={t('settings.dailyReminder.enabled')}
          hint={t('settings.dailyReminder.toggleHint')}
          disabled={isBusy}
          value={preference?.enabled ?? false}
          onToggle={() => toggleReminder(!(preference?.enabled ?? false))}
        />
        <SettingsNotificationDivider inset={16} />
        <Pressable
          accessibilityHint={t('settings.dailyReminder.timeHint')}
          accessibilityLabel={
            preference == null
              ? t('settings.dailyReminder.chooseTime')
              : t('settings.dailyReminder.changeTimeAccessibility', {
                  time: formatDailyReminderTime(
                    preference.hour,
                    preference.minute,
                  ),
                })
          }
          accessibilityRole="button"
          disabled={isBusy}
          onPress={() => openPicker()}
          style={({ pressed }) => [styles.timeRow, pressed && styles.pressed]}
          testID="settings-daily-reminder-time"
        >
          <Text style={styles.timeTitle}>
            {t('settings.dailyReminder.time')}
          </Text>
          <View style={styles.timeValueContainer}>
            <Text style={styles.timeValue}>
              {preference == null
                ? t('settings.dailyReminder.chooseTime')
                : formatDailyReminderTime(preference.hour, preference.minute)}
            </Text>
            {preference != null ? (
              <Text style={styles.changeTime}>
                {t('settings.dailyReminder.changeTime')}
              </Text>
            ) : null}
          </View>
        </Pressable>
        <SettingsDailyReminderStatus
          onRetry={retry}
          preference={preference}
          state={state}
        />
      </View>

      <SettingsDailyReminderTimePicker
        fullWindow={fullWindow}
        onCancel={closePicker}
        onSave={confirmPicker}
        onValueChange={setPickerValue}
        enableWhenSaved={enableAfterPicker}
        value={pickerValue}
        visible={pickerVisible}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  section: { gap: appSpacing.sm },
  sectionHeading: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: appSpacing.sm,
    paddingLeft: appSpacing.lg,
  },
  sectionTitle: {
    color: appColors.secondary,
    flex: 1,
    fontSize: appFontSizes.subhead,
    fontWeight: '600',
  },
  card: {
    backgroundColor: appColors.surface,
    borderColor: appColors.border,
    borderRadius: appRadii.md,
    borderWidth: 0,
    overflow: 'hidden',
  },
  timeRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: appSpacing.md,
    justifyContent: 'space-between',
    minHeight: 58,
    paddingHorizontal: appSpacing.lg,
    paddingVertical: appSpacing.sm,
  },
  pressed: { opacity: 0.65 },
  timeTitle: {
    color: appColors.text,
    flex: 1,
    minWidth: 0,
    fontSize: appFontSizes.body,
  },
  timeValueContainer: {
    alignItems: 'flex-end',
    gap: appSpacing.micro,
    maxWidth: '55%',
  },
  timeValue: { color: appColors.primaryText, fontSize: appFontSizes.body },
  changeTime: { color: appColors.secondary, fontSize: appFontSizes.footnote },
});
