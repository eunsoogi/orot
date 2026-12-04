import { NativeModules } from 'react-native';
import type { TestEntrySettingsManager } from './testEntrySettingsObservation';
import type { HealthKitAutoSyncFeature } from '../src/healthkit/autoSyncCheckpoint';
import { HealthKitFixtureApp } from './HealthKitFixtureApp';

const commonObservationFeatures: readonly HealthKitAutoSyncFeature[] = [
  'heartRate',
  'steps',
  'bodyMass',
];

const workoutRecoveryFeatures = ['heartRate', 'workouts'] as const;

/** Keeps this capability fixture separate from the production Records navigation. */
export function CommonObservationsProbe() {
  const manager = NativeModules.SettingsManager as
    TestEntrySettingsManager | undefined;
  const settings = manager?.settings ?? manager?.getConstants?.()?.settings;
  const recovery = settings?.OROT_HEALTH_FIXTURE_WORKOUT_RECOVERY;
  return (
    <HealthKitFixtureApp
      features={
        recovery === 'YES' || recovery === true
          ? workoutRecoveryFeatures
          : commonObservationFeatures
      }
    />
  );
}
