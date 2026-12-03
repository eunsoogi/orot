import '../src/agent/polyfills';
import { useEffect, useMemo, useState } from 'react';
import {
  AppRegistry,
  NativeModules,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import App from '../App';
import { name as appName } from '../app.json';
import {
  openLocalAgentMemoryDatabase,
  openLocalStorage,
} from '../src/storage/secureDatabase';
import { prepareRoutesGeneratedRecords } from './routesGeneratedRecordsPreparation';
import { seedRoutesGeneratedRecords } from './routesGeneratedRecordsFixture';
import { MaterialSwipeInputObservation } from '../src/layout/materialSwipeInputObservation';
import {
  observeMaterialSwipeReversal,
  type MaterialSwipeRelease,
} from './materialSwipeReversalObservation';

const settings =
  NativeModules.SettingsManager?.settings ??
  NativeModules.SettingsManager?.getConstants?.().settings ??
  {};
// One preparation per app process; StrictMode remounts never seed a second time.
let preparation: Promise<void> | undefined;
function prepare() {
  return (preparation ??= prepareRoutesGeneratedRecords(settings, {
    nativeTestControl: Boolean(NativeModules.OrotTestControl),
    open: async () => ({
      database: await openLocalAgentMemoryDatabase(),
      records: await openLocalStorage(),
    }),
    seed: seedRoutesGeneratedRecords,
  }));
}

/** Mount the unmodified production App only after the synthetic writers commit.
 * The real appearance gate, local readers, navigation and consent remain in charge. */
export function RoutesGeneratedRecordsApp({
  prepareFixture = prepare,
}: {
  readonly prepareFixture?: () => Promise<void>;
}) {
  const [state, setState] = useState('preparing');
  useEffect(() => {
    let active = true;
    prepareFixture().then(
      () => {
        if (active) setState('ready');
      },
      () => {
        if (active) setState('failed');
      },
    );
    return () => {
      active = false;
    };
  }, [prepareFixture]);
  return state === 'ready' ? (
    settings.OROT_TEST_MATERIAL_SWIPE_INPUT === 'YES' ? (
      <MaterialSwipeProbe />
    ) : (
      <App />
    )
  ) : (
    <Text testID="routes-generated-records-fixture-state">{state}</Text>
  );
}
// This marker is present only inside the already admitted synthetic route.
function MaterialSwipeProbe() {
  const [release, setRelease] = useState<MaterialSwipeRelease>();
  const observe = useMemo(() => observeMaterialSwipeReversal(setRelease), []);
  return (
    <MaterialSwipeInputObservation.Provider value={observe}>
      <View style={styles.container}>
        <App />
        <Text
          accessible
          accessibilityLabel={release ? JSON.stringify(release) : 'waiting'}
          pointerEvents="none"
          style={styles.marker}
          testID="material-swipe-reversal-observation"
        >
          {release ? 'Release captured' : 'Waiting for a continuous reversal'}
        </Text>
      </View>
    </MaterialSwipeInputObservation.Provider>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  marker: { position: 'absolute', top: 0, left: 0, opacity: 0.05 },
});

AppRegistry.registerComponent(appName, () => RoutesGeneratedRecordsApp);
