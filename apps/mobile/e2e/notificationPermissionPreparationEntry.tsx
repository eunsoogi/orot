import { useEffect, useState } from 'react';
import {
  AppRegistry,
  Button,
  NativeModules,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { name as appName } from '../app.json';

/** Explicit test entry uses the ordinary user permission request without scheduling a reminder. */
export function NotificationPermissionPreparation() {
  const [status, setStatus] = useState('loading');
  const manager = NativeModules.SettingsManager;
  const settings =
    manager?.settings ?? manager?.getConstants?.().settings ?? {};
  const admitted =
    Boolean(NativeModules.OrotTestControl) &&
    settings.OROT_TEST_SCENARIO === 'notification-permission-preparation' &&
    settings.OROT_NOTIFICATION_PERMISSION_PREP === 'synthetic';
  useEffect(() => {
    if (!admitted) {
      setStatus('unavailable');
      return;
    }
    // A bridge lookup can throw before returning a promise. Expose that failure
    // as a terminal diagnostic status so XCTest can stop before the OS prompt.
    Promise.resolve()
      .then(() => NativeModules.AppointmentReminderModule.authorizationStatus())
      .then((value: string) => setStatus(value))
      .catch(() => setStatus('error'));
  }, [admitted]);
  return (
    <View style={styles.root}>
      <Text testID="notification-permission-status">{status}</Text>
      <Button
        testID="notification-permission-request"
        title="Request notification permission"
        disabled={!admitted || status !== 'notDetermined'}
        onPress={() => {
          setStatus('requesting');
          NativeModules.AppointmentReminderModule.requestAuthorization()
            .then((value: string) => setStatus(value))
            .catch(() => setStatus('error'));
        }}
      />
    </View>
  );
}
const styles = StyleSheet.create({ root: { padding: 32, paddingTop: 100 } });
AppRegistry.registerComponent(appName, () => NotificationPermissionPreparation);
