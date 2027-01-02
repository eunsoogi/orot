import '../src/agent/polyfills';
import {
  AppRegistry,
  NativeModules,
  Settings,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import {
  useEffect,
  useRef,
  useState,
  type ComponentType,
  type ComponentRef,
  type PropsWithChildren,
} from 'react';
import { name as appName } from '../app.json';
import { t } from '../src/i18n';
import { selectTestRoute } from './testRoute';
import { startTestOperationRunner } from './testOperationRunner';
import { registerCapabilityTestEntry } from './capabilityTestEntry';
import { registerTestApplicationRenderer } from './testApplicationRenderer';
import {
  captureNavigationTestSnapshot,
  registerNavigationTestObserver,
} from '../src/navigation/navigationTestObservation';
import { AppearanceTestObservation } from './AppearanceTestObservation';
import { compactNavigationObservation } from './compactNavigationObservation';
import { ReminderTestObservation } from './ReminderTestObservation';
import { RotationGeometryRequest } from './RotationGeometryRequest';
import {
  readInitialTestEntrySettings,
  type TestEntrySettingsManager,
} from './testEntrySettingsObservation';

const {
  settings,
  route,
  observation: initialSettingsObservation,
  appearanceObservation,
  reminderObservation,
} = readInitialTestEntrySettings(
  NativeModules.SettingsManager as TestEntrySettingsManager | undefined,
  selectTestRoute,
);
// Arm one OS-owned cold launch in the disposable test product and consume it
// at startup even if iOS did not carry the original XCTest arguments forward.
const pendingReminder = settings.OROT_TEST_DAILY_REMINDER_HISTORY_COLD_PENDING;
if (pendingReminder === 'YES' || pendingReminder === 'ready') {
  Settings.set({ OROT_TEST_DAILY_REMINDER_HISTORY_COLD_PENDING: 'NO' });
} else if (
  (route === 'daily-reminder-history-retry' ||
    route === 'daily-reminder-history-ready') &&
  settings.OROT_TEST_DAILY_REMINDER_HISTORY_COLD === 'YES'
) {
  Settings.set({
    OROT_TEST_DAILY_REMINDER_HISTORY_COLD_PENDING:
      route === 'daily-reminder-history-ready' ? 'ready' : 'YES',
  });
}
const lifecycleObservation = initialSettingsObservation.lifecycleObservation;
const geometryObservation = initialSettingsObservation.geometryObservation;
// Keep the selected route beside the one initial flag snapshot for the AI diagnostic case.
const initialTestEntryObservation = {
  selectedRoute: route,
  ...initialSettingsObservation,
};
if (lifecycleObservation) {
  registerNavigationTestObserver(value =>
    NativeModules.OrotTestControl.recordObservation(value),
  );
}

// XCUITest frames omit UIView.safeAreaInsets. Read the test root directly from UIKit.
if (geometryObservation || appearanceObservation || reminderObservation) {
  AppRegistry.setWrapperComponentProvider(() => TestObservationWrapper);
}
// This entry is bundled only for integration test products. An app-hosted XCTest must
// call the production services without starting an unrelated JS Speech probe.
if (route === 'test-host') {
  AppRegistry.registerComponent(appName, () => IntegrationTestHost);
} else if (route === 'manual-history-recovery' || route === 'memory-history') {
  // Keep the one-shot opener failure isolated to this explicitly admitted test entry.
  require('./manualHistoryRecoveryEntry');
} else if (route === 'speech') {
  require('./transcriptionProbeEntry');
} else if (route === 'openai-provider') {
  require('./openaiProviderProbeEntry');
} else if (route === 'next-visit-questions') {
  require('./nextVisitQuestionsProbeEntry');
} else if (!registerCapabilityTestEntry(route, settings)) {
  require('./e2eRouterEntry');
}
function IntegrationTestHost() {
  const [applicationVisible, setApplicationVisible] = useState(false);
  useEffect(
    () => registerTestApplicationRenderer(() => setApplicationVisible(true)),
    [],
  );
  useEffect(startTestOperationRunner, []);
  // Loading App only on request keeps domain service cases independent of route startup and provider effects.
  if (applicationVisible) {
    const Application = require('../App').default as ComponentType;
    return <Application />;
  }
  return (
    <View style={styles.host}>
      <View
        accessible
        accessibilityLabel="Integration test host"
        style={StyleSheet.absoluteFill}
        testID="integration-test-host"
      />
    </View>
  );
}
// Test wrappers observe layout and reapply XCTest appearance through a test-only native window refresh, retaining the production screen tree.
function TestObservationWrapper({ children }: PropsWithChildren) {
  const content = geometryObservation ? (
    <GeometryTestWrapper>{children}</GeometryTestWrapper>
  ) : (
    children
  );
  const observed = appearanceObservation ? (
    <AppearanceTestObservation>{content}</AppearanceTestObservation>
  ) : (
    content
  );
  return reminderObservation ? (
    <ReminderTestObservation
      originControl={settings.OROT_TEST_REMINDER_ORIGIN_CONTROL === 'YES'}
    >
      {observed}
    </ReminderTestObservation>
  ) : (
    observed
  );
}
type RootSafeAreaMetrics = {
  frame: { x: number; y: number; width: number; height: number };
  insets: { top: number; right: number; bottom: number; left: number };
};
function GeometryTestWrapper({ children }: PropsWithChildren) {
  const [metrics, setMetrics] = useState<RootSafeAreaMetrics | null>(null);
  const navigationMarker = useRef<ComponentRef<typeof Text>>(null);
  const gestureMarker = useRef<ComponentRef<typeof Text>>(null);
  useEffect(() => {
    let active = true;
    let reading = false;
    // Reuse the test-only snapshot cadence; read the physical root independently.
    const sample = async () => {
      if (reading) return;
      reading = true;
      try {
        const next =
          (await NativeModules.OrotTestControl.rootSafeAreaSnapshot()) as RootSafeAreaMetrics | null;
        if (!active) return;
        setMetrics(current =>
          JSON.stringify(current) === JSON.stringify(next) ? current : next,
        );
        if (!lifecycleObservation) return;
        const value = await captureNavigationTestSnapshot(() =>
          NativeModules.OrotTestControl.navigationSnapshot(),
        );
        if (active) {
          navigationMarker.current?.setNativeProps({
            accessibilityLabel: JSON.stringify(value),
          });
          gestureMarker.current?.setNativeProps({
            accessibilityLabel: compactNavigationObservation(value),
          });
        }
      } finally {
        reading = false;
      }
    };
    const read = () => {
      sample().catch(() => {
        if (active) setMetrics(null);
      });
    };
    const timer = setInterval(read, 200);
    read();
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, []);
  return (
    <View collapsable={false} style={styles.host} testID="safe-area-test-root">
      {children}
      <RotationGeometryRequest
        session={settings.OROT_TEST_ROTATION_GEOMETRY_SESSION}
      />
      {lifecycleObservation ? (
        <View pointerEvents="none" style={styles.geometryMarker}>
          {route === 'ai-feature-visit-questions' ? (
            <Text
              accessible
              accessibilityLabel={JSON.stringify(initialTestEntryObservation)}
              style={styles.geometryMarkerText}
              testID="test-entry-settings-observation"
            >
              {t('probe.layout.layoutObservation')}
            </Text>
          ) : null}
          <Text
            ref={navigationMarker}
            accessible
            accessibilityLabel="{}"
            style={styles.geometryMarkerText}
            testID="navigation-test-observation"
          >
            {t('probe.layout.layoutObservation')}
          </Text>
          <Text
            ref={gestureMarker}
            accessible
            accessibilityLabel="{}"
            style={styles.geometryMarkerText}
            testID="navigation-gesture-observation"
          >
            {t('probe.layout.layoutObservation')}
          </Text>
        </View>
      ) : null}
      {metrics ? (
        <View pointerEvents="none" style={styles.geometryMarker}>
          <Text
            accessible
            accessibilityLabel={JSON.stringify(metrics)}
            style={styles.geometryMarkerText}
            testID="safe-area-test-observation"
          >
            {t('probe.layout.layoutObservation')}
          </Text>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  host: { flex: 1 },
  geometryMarker: { position: 'absolute', left: 0, top: 0 },
  geometryMarkerText: { fontSize: 1 },
});
