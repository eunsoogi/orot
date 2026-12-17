import { NativeModules } from 'react-native';
import type { HealthKitAutoSyncFeature } from '../src/healthkit/autoSyncCheckpoint';
import { HealthKitFixtureApp } from './HealthKitFixtureApp';
import type { TestEntrySettingsManager } from './testEntrySettingsObservation';

const commonObservationFeatures: readonly HealthKitAutoSyncFeature[] = [
  'heartRate',
  'steps',
  'bodyMass',
];
const recordsWorkoutFeatures = ['workouts', 'heartRate'] as const;
const workoutRecoveryFeatures = ['heartRate', 'workouts'] as const;

/** Selects the independent synthetic Records and Overview journeys at launch. */
export function CommonObservationsProbe() {
  const manager = NativeModules.SettingsManager as
    TestEntrySettingsManager | undefined;
  const settings = manager?.settings ?? manager?.getConstants?.()?.settings;
  const recordsMode = settings?.OROT_RECORDS_WORKOUT_FIXTURE;
  // The deadline case uses the same synthetic authorization cohort as the other Records modes.
  if (
    recordsMode === 'linked' ||
    recordsMode === 'empty' ||
    recordsMode === 'deadline'
  ) {
    return <HealthKitFixtureApp features={recordsWorkoutFeatures} />;
  }
  const recovery = settings?.OROT_HEALTH_FIXTURE_WORKOUT_RECOVERY;
  return (
    <HealthKitFixtureApp
      stepsTimeout={settings?.OROT_TEST_RECORDS_STEPS_TIMEOUT === 'YES'}
      features={
        recovery === 'YES' || recovery === true
          ? workoutRecoveryFeatures
          : commonObservationFeatures
      }
    />
  );
}
