import { fireEvent, screen } from '@testing-library/react-native';

export async function selectDailyReminderTime() {
  const picker = screen.getByTestId(
    'settings-daily-reminder-native-time-picker',
  );
  const selected = new Date(picker.props.timestamp);
  selected.setHours(20, 15, 0, 0);
  await fireEvent(picker, 'dateChange', {
    nativeEvent: {
      timestamp: selected.getTime(),
      utcOffset: -selected.getTimezoneOffset(),
    },
  });
}
