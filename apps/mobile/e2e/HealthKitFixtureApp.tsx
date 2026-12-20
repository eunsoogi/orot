import { useEffect, useMemo, useState } from 'react';
import { NativeModules, StyleSheet, Text, View } from 'react-native';
import type { HealthKitAutoSyncFeature } from '../src/healthkit/autoSyncCheckpoint';
import App from '../App';
import {
  observeHealthImportDiagnostics,
  type HealthImportDiagnostic,
} from '../src/healthkit/healthImportDiagnostic';
import { appearanceStore } from '../src/assistantAppearance/appearanceStore';
import { prepareHealthImportAppearance } from './healthImportAppearanceFixture';
import { listLocalHealthObservationPage } from '../src/healthkit/healthObservationLibrary';
import { recordsMonthChartTimeoutFixture } from './recordsMonthChartTimeoutFixture';

interface SimulatorHealthKitFixtureModule {
  prepareSyntheticFixtures(
    features: readonly HealthKitAutoSyncFeature[],
  ): Promise<{ readonly mode: string }>;
  removeSyntheticFixture(): Promise<void>;
}

const healthKitFixture =
  NativeModules.HealthKitModule as SimulatorHealthKitFixtureModule;

/** Primes only the in-memory Simulator fixture before App's startup auto-sync begins. */
export function HealthKitFixtureApp({
  features,
  stepsTimeout = false,
}: {
  readonly features: readonly HealthKitAutoSyncFeature[];
  readonly stepsTimeout?: boolean;
}) {
  const [status, setStatus] = useState<
    | 'preparing'
    | 'ready'
    | 'synthetic-fixture-failed'
    | 'appearance-preparation-failed'
  >('preparing');
  const failed =
    status === 'synthetic-fixture-failed' ||
    status === 'appearance-preparation-failed';

  const [diagnostics, setDiagnostics] = useState<HealthImportDiagnostic[]>([]);
  const [stepsWitness, setStepsWitness] = useState('waiting');
  const loadHealthObservationPage = useMemo(
    () =>
      stepsTimeout
        ? recordsMonthChartTimeoutFixture(
            listLocalHealthObservationPage,
            setStepsWitness,
          )
        : undefined,
    [stepsTimeout],
  );
  const settings =
    NativeModules.SettingsManager?.settings ??
    NativeModules.SettingsManager?.getConstants?.().settings;
  const diagnosticEnabled = ['linked', 'empty'].includes(
    settings?.OROT_RECORDS_WORKOUT_FIXTURE,
  );

  useEffect(() => {
    let active = true;
    const stopDiagnostics = diagnosticEnabled
      ? observeHealthImportDiagnostics(event => {
          if (active)
            setDiagnostics(previous => [...previous, event].slice(-32));
        })
      : () => {};
    let prepared = false;
    healthKitFixture
      .prepareSyntheticFixtures([...features])
      .then(async result => {
        if (result.mode !== 'synthetic') {
          throw new Error('The Simulator fixture was not synthetic.');
        }
        prepared = true;
        if (diagnosticEnabled) {
          const expected =
            features.length === 2 &&
            features.includes('workouts') &&
            features.includes('heartRate');
          setDiagnostics(previous => [
            ...previous,
            expected ? 'fixture_ready' : 'fixture_scope_mismatch',
          ]);
        }
        const manager = NativeModules.SettingsManager as
          | {
              settings?: Record<string, unknown>;
              getConstants?: () => { settings?: Record<string, unknown> };
            }
          | undefined;
        // Mount the real gate only after the explicitly requested synthetic preference commits.
        await prepareHealthImportAppearance(
          manager?.settings ?? manager?.getConstants?.().settings,
          appearanceStore,
        );
        if (active) setStatus('ready');
        else await healthKitFixture.removeSyntheticFixture();
      })
      .catch(() => {
        // The UI test needs a fixed stage, without storage details or caught error text.
        if (active)
          setStatus(
            prepared
              ? 'appearance-preparation-failed'
              : 'synthetic-fixture-failed',
          );
      });

    return () => {
      active = false;
      stopDiagnostics();
      if (prepared)
        healthKitFixture.removeSyntheticFixture().catch(() => undefined);
    };
  }, [features, diagnosticEnabled]);

  return (
    <View style={styles.container}>
      {diagnosticEnabled ? (
        <Text
          testID="health-import-diagnostic"
          accessibilityLabel={diagnostics.join(',')}
          style={styles.diagnostic}
        />
      ) : null}
      {stepsTimeout ? (
        <Text
          testID="health-records-steps-read-witness"
          accessibilityLabel={stepsWitness}
          style={styles.diagnostic}
        />
      ) : null}
      {status === 'ready' ? (
        <App loadHealthObservationPage={loadHealthObservationPage} />
      ) : (
        <Text
          accessibilityRole="alert"
          accessibilityLabel={failed ? status : undefined}
          testID={
            failed ? 'healthkit-fixture-failure' : 'healthkit-fixture-status'
          }
        >
          {failed ? 'failed' : status}
        </Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  diagnostic: { position: 'absolute', width: 1, height: 1, opacity: 0.01 },
});
