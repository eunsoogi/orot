import { useMemo } from 'react';
import {
  AppRegistry,
  Button,
  NativeModules,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useState } from 'react';
import { name as appName } from '../app.json';
import { appContentLayoutOwner } from '../src/navigation/appContentLayoutPolicy';
import { NavigationRouteAdapter } from '../src/navigation/NavigationRouteAdapter';
import { createNavigationController } from '../src/navigation/navigationController';
import type { AppNavigationRoute } from '../src/routes/appNavigationRoute';
import { HealthDataIntegrationScreen } from '../src/routes/HealthDataIntegrationScreen';
import { SettingsRoute } from '../src/routes/SettingsRoute';

// Synthetic content stays inside the same root scroll owner as the actual Settings route.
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
        actions.route.name === 'settings-health-data' ? (
          <View style={styles.screen}>
            <HealthDataIntegrationScreen
              loaded
              loadFailed={false}
              notice={null}
              saving={false}
              selected={new Set()}
              onRetryLoad={() => undefined}
              onSave={() => undefined}
              onToggle={() => undefined}
              testScrollContent={
                <View
                  testID="health-data-synthetic-overflow"
                  style={styles.syntheticContent}
                >
                  <Text>Synthetic health scroll range</Text>
                </View>
              }
            />
            <View style={styles.controls}>
              <Button
                testID="health-scroll-capture-start"
                title="Start capture"
                onPress={() => {
                  NativeModules.OrotTestControl.startHealthScrollCapture()
                    .then(() => setResult('recording'))
                    .catch(() => setResult('error'));
                }}
              />
              <Button
                testID="health-scroll-capture-stop"
                title="Stop capture"
                onPress={() => {
                  NativeModules.OrotTestControl.stopHealthScrollCapture()
                    .then((value: string) => setResult(value))
                    .catch(() => setResult('error'));
                }}
              />
              <Text testID="health-scroll-capture-result">{result}</Text>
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
              onOpenPrivacy={() => undefined}
              onOpenPrivacyPolicy={() => undefined}
              onOpenHealthData={() => actions.push('settings-health-data')}
              onOpenSyncStatus={() => undefined}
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
