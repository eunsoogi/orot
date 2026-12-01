import type { HealthKitAutoSyncFeature } from '../src/healthkit/autoSyncCheckpoint';
import { NativeModules } from 'react-native';
import { HealthKitFixtureApp } from './HealthKitFixtureApp';

const commonObservationFeatures: readonly HealthKitAutoSyncFeature[] = [
  'heartRate',
  'steps',
  'bodyMass',
];
const recordsWorkoutFeatures = ['workouts', 'heartRate'] as const;

/** Keeps this capability fixture separate from the production Records navigation. */
export function CommonObservationsProbe() {
  const manager = NativeModules.SettingsManager;
  const settings = manager?.settings ?? manager?.getConstants?.().settings;
  const features = ['linked', 'empty'].includes(
    settings?.OROT_RECORDS_WORKOUT_FIXTURE,
  )
    ? recordsWorkoutFeatures
    : commonObservationFeatures;
  return <HealthKitFixtureApp features={features} />;
}
