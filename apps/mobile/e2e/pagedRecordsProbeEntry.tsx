// Hermes must install the real agent polyfills before App imports LangGraph.
import '../src/agent/polyfills';
import 'react-native-get-random-values';
import { useCallback, useState } from 'react';
import {
  AppRegistry,
  Button,
  NativeModules,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import type { HealthObservation } from '@orot/domain';
import type {
  HealthObservationCursor,
  HealthObservationPage,
} from '@orot/storage';
import { createCalendarClassificationFixtures } from './calendarClassificationFixtures';
import App from '../App';
import { name as appName } from '../app.json';
import type { TestEntrySettingsManager } from './testEntrySettingsObservation';

const hourMs = 60 * 60 * 1000;
const fixtureNow = Date.now();
const settingsManager = NativeModules.SettingsManager as
  TestEntrySettingsManager | undefined;
const samplesLibraryScroll =
  (settingsManager?.settings ?? settingsManager?.getConstants?.()?.settings)
    ?.OROT_TEST_HEALTH_LIBRARY_SCROLL === 'YES';
// Classification still uses the actual selected model; only Calendar and session storage are synthetic.
const { bridge: calendarBridge, repository } =
  createCalendarClassificationFixtures(fixtureNow);
const loadAppointments = async () => repository;

// UI covers FlatList pagination and UIKit gestures. The real SQLCipher operation covers 1,503 rows/default 50.
const healthRecordCount = 9;
const pageSize = 4;
function observationAt(index: number): HealthObservation {
  const effectiveAt = new Date(fixtureNow - index * hourMs).toISOString();
  return {
    id: `synthetic-health-${String(index).padStart(4, '0')}`,
    effectiveAt,
    recordedAt: effectiveAt,
    ingestedAt: new Date(fixtureNow).toISOString(),
    provenance: {
      origin: 'imported',
      sourceRecordIds: [],
      source: {
        system: 'healthkit',
        sourceIdentifier: 'synthetic-ui-fixture',
      },
    },
    reviewState: { status: 'unreviewed' },
    observationKind: 'measurement',
    concept: 'heart_rate',
    value: { kind: 'quantity', amount: 60 + (index % 30), unit: 'count/min' },
  };
}

/** Small pages cross the production list's onEndReached boundary without a long scroll-to-row setup. */
async function loadHealthObservationPage(
  cursor: HealthObservationCursor | null,
): Promise<HealthObservationPage> {
  const start = cursor
    ? Number(cursor.id.slice('synthetic-health-'.length)) + 1
    : 0;
  if (!Number.isInteger(start) || start < 0 || start > healthRecordCount) {
    throw new Error('Invalid synthetic health cursor.');
  }
  const records = Array.from(
    { length: Math.min(pageSize, healthRecordCount - start) },
    (_, offset) => observationAt(start + offset),
  );
  const last = records[records.length - 1];
  return {
    records,
    nextCursor:
      start + records.length < healthRecordCount && last
        ? { id: last.id, effectiveAt: last.effectiveAt }
        : null,
  };
}

/** Uses production screens, native recording, provider selection and actual Apple availability. */
function PagedRecordsProbeEntry() {
  const [requestedCursors, setRequestedCursors] = useState<string[]>([]);
  const loadPage = useCallback((cursor: HealthObservationCursor | null) => {
    setRequestedCursors(current => [...current, cursor?.id ?? 'first']);
    return loadHealthObservationPage(cursor);
  }, []);
  return (
    <View style={styles.container}>
      <App
        calendarBridge={calendarBridge}
        loadAppointments={loadAppointments}
        loadHealthObservationPage={loadPage}
      />
      {samplesLibraryScroll && <HealthLibrarySamplingControls />}
      <Text
        testID="health-pagination-requests"
        style={styles.observation}
        pointerEvents="none"
      >
        {JSON.stringify({ pageSize, requestedCursors })}
      </Text>
    </View>
  );
}

/** The isolated sampling control stays on the left, away from the menu and rail under test. */
function HealthLibrarySamplingControls() {
  const [result, setResult] = useState('idle');
  const sampling = result === 'sampling';
  return (
    <View style={styles.samplingControls}>
      <Button
        testID="health-library-scroll-sampling"
        title={sampling ? 'Stop sampling' : 'Start sampling'}
        onPress={async () => {
          try {
            const control = NativeModules.OrotTestControl;
            setResult(
              sampling
                ? await control.stopHealthScrollSampling()
                : await control.startHealthScrollSampling(),
            );
          } catch {
            setResult('error');
          }
        }}
      />
      <Text testID="health-library-scroll-sampling-result">{result}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  observation: { position: 'absolute', top: 0, left: 0, fontSize: 1 },
  samplingControls: { position: 'absolute', left: 12, bottom: 100, width: 132 },
});

AppRegistry.registerComponent(appName, () => PagedRecordsProbeEntry);
