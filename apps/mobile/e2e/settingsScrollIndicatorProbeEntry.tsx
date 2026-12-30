import { useMemo, useState } from 'react';
import {
  AppRegistry,
  Button,
  NativeModules,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { name as appName } from '../app.json';
import { appContentLayoutOwner } from '../src/navigation/appContentLayoutPolicy';
import { NavigationRouteAdapter } from '../src/navigation/NavigationRouteAdapter';
import { createNavigationController } from '../src/navigation/navigationController';
import type { AppNavigationRoute } from '../src/routes/appNavigationRoute';
import { emptyCalendarAutoSyncState } from '../src/calendar/calendarAutoSyncState';
import { SettingsPermissionsAndSyncRoute } from '../src/routes/SettingsPermissionsAndSyncRoute';
import { SettingsRoute } from '../src/routes/SettingsRoute';

const calendarSync = {
  ...emptyCalendarAutoSyncState,
  loading: false,
  refresh: async () => undefined,
  requestAccess: async () => null,
};

// Capture the pushed page's actual shared scroll owner and its natural
// overflow. Neither the synthetic Calendar nor the probe starts Health sync.
function SettingsScrollIndicatorProbe() {
  const controller = useMemo(
    () => createNavigationController<AppNavigationRoute>('root'),
    [],
  );
  const [result, setResult] = useState('idle');
  return (
    <NavigationRouteAdapter
      contentLayoutOwner={appContentLayoutOwner}
      controller={controller}
      rootTabs={route =>
        route.name === 'root'
          ? { activeTab: 'settings', onSelect: () => undefined }
          : undefined
      }
      scrollable={route => route.name === 'root'}
    >
      {actions =>
        actions.route.name === 'settings-privacy' ? (
          <View style={styles.screen}>
            <SettingsPermissionsAndSyncRoute
              calendarSync={calendarSync}
              ownership={actions.ownership}
            />
            <View style={styles.controls}>
              <Button
                testID="health-scroll-sampling-start"
                title="Start sampling"
                onPress={() => {
                  NativeModules.OrotTestControl.startHealthScrollSampling()
                    .then(() => setResult('sampling'))
                    .catch(() => setResult('error'));
                }}
              />
              <Button
                testID="health-scroll-sampling-stop"
                title="Stop sampling"
                onPress={() => {
                  NativeModules.OrotTestControl.stopHealthScrollSampling()
                    .then((value: string) => setResult(value))
                    .catch(() => setResult('error'));
                }}
              />
              <Text testID="health-scroll-sampling-result">{result}</Text>
            </View>
          </View>
        ) : (
          <>
            <SettingsRoute
              selectedProvider="Synthetic provider"
              onOpenProviderSettings={() => undefined}
              onOpenAccounts={() => undefined}
              onOpenDisplayMode={() => undefined}
              onOpenNotifications={() => undefined}
              onOpenMemory={() => undefined}
              onOpenPrivacy={() => actions.push('settings-privacy')}
              onOpenPrivacyPolicy={() => undefined}
            />
            <View
              testID="settings-scroll-synthetic-content"
              style={styles.syntheticContent}
            >
              <Text>Synthetic scroll range</Text>
            </View>
          </>
        )
      }
    </NavigationRouteAdapter>
  );
}

const styles = StyleSheet.create({
  syntheticContent: { height: 2400 },
  screen: { flex: 1 },
  controls: { position: 'absolute', left: 0, top: 0, backgroundColor: '#777' },
});

AppRegistry.registerComponent(appName, () => SettingsScrollIndicatorProbe);
