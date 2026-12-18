import { measuredModalStyle } from '../layout/useRailPreservingModal';
import { NavigationModal } from '../navigation/NavigationModal';
import DateTimePicker from '@react-native-community/datetimepicker';
import { Platform, StyleSheet, View } from 'react-native';
import { ConfirmActionSheetSurface } from '../layout/ConfirmActionSheetSurface';
import { AppButton } from '../layout/AppButton';
import { AppText as Text } from '../layout/AppText';
import { appColors } from '../layout/appColors';
import { t } from '../i18n';
import { appSpacing } from '../layout/appSpacing';
import { appFontSizes } from '../layout/appTypography';

interface SettingsDailyReminderTimePickerProps {
  readonly fullWindow: boolean;
  readonly onCancel: () => void;
  readonly enableWhenSaved: boolean;
  readonly onSave: () => void;
  readonly onValueChange: (value: Date) => void;
  readonly value: Date;
  readonly visible: boolean;
}

/** Keeps picker edits temporary until the person explicitly confirms the time. */
export function SettingsDailyReminderTimePicker({
  fullWindow,
  onCancel,
  onSave,
  onValueChange,
  enableWhenSaved,
  value,
  visible,
}: SettingsDailyReminderTimePickerProps) {
  const saveLabel = enableWhenSaved
    ? t('settings.dailyReminder.enableWithTime')
    : t('settings.dailyReminder.saveTime');
  const picker = (
    <DateTimePicker
      accessibilityLabel={t('settings.dailyReminder.pickerTitle')}
      display={Platform.OS === 'ios' ? 'spinner' : 'default'}
      locale={Platform.OS === 'ios' ? 'ko-KR' : undefined}
      mode="time"
      onChange={(event, selectedDate) => {
        if (event.type === 'dismissed') {
          onCancel();
        } else if (selectedDate != null) {
          onValueChange(selectedDate);
        }
      }}
      testID="settings-daily-reminder-native-time-picker"
      value={value}
    />
  );
  return (
    <NavigationModal
      onDismiss={onCancel}
      onRequestClose={onCancel}
      presentationStyle={measuredModalStyle(
        Platform.OS === 'ios' && fullWindow,
      )}
      visible={visible}
    >
      {Platform.OS === 'ios' ? (
        <ConfirmActionSheetSurface
          centeredContent
          cancel={{
            id: 'page:cancel-daily-reminder-time',
            label: t('settings.dailyReminder.cancel'),
            testID: 'settings-daily-reminder-cancel',
          }}
          confirm={{
            id: 'page:save-daily-reminder-time',
            label: saveLabel,
            testID: 'settings-daily-reminder-save-time',
          }}
          confirmDisabled={false}
          onCancel={onCancel}
          onConfirm={onSave}
          dockTestID="settings-daily-reminder-actions"
          windowTestID="settings-daily-reminder-picker-sheet"
        >
          <View style={[styles.sheet, styles.centeredPicker]}>{picker}</View>
        </ConfirmActionSheetSurface>
      ) : (
        <View
          style={styles.sheet}
          testID="settings-daily-reminder-picker-sheet"
        >
          <Text accessibilityRole="header" style={styles.title}>
            {t('settings.dailyReminder.pickerTitle')}
          </Text>
          {picker}
          <View style={styles.actions}>
            <AppButton
              onPress={onCancel}
              size="compact"
              title={t('settings.dailyReminder.cancel')}
              variant="cancel"
              testID="settings-daily-reminder-cancel"
            />
            <AppButton
              onPress={onSave}
              size="compact"
              title={saveLabel}
              testID="settings-daily-reminder-save-time"
            />
          </View>
        </View>
      )}
    </NavigationModal>
  );
}

const styles = StyleSheet.create({
  sheet: {
    backgroundColor: appColors.background,
    flexGrow: 1,
    gap: appSpacing.xl,
    justifyContent: 'center',
    padding: appSpacing.xxl,
  },
  centeredPicker: { flexGrow: 0 },
  title: {
    color: appColors.text,
    fontSize: appFontSizes.sectionLarge,
    fontWeight: '700',
  },
  actions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: appSpacing.md,
    justifyContent: 'flex-end',
  },
});
