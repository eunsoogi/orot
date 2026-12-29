import { Alert } from 'react-native';
import { t } from '../i18n';
import { mayOpenClearedNotice } from '../localDataClear/clearedNoticeTaps';

/** A stale appointment is distinct from a temporary storage or navigation failure. */
export function showReminderUnavailable(reason: 'stale' | 'error') {
  if (reason === 'stale' && mayOpenClearedNotice()) return;
  Alert.alert(
    t('medicalAppointments.reminder.openTitle'),
    reason === 'stale'
      ? t('medicalAppointments.reminder.stale')
      : t('medicalAppointments.reminder.unavailable'),
  );
}

export function showDailyReminderUnavailable() {
  Alert.alert(t('dailyReminder.openTitle'), t('dailyReminder.openError'));
}
