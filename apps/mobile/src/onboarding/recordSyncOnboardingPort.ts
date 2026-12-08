import { Platform } from 'react-native';
import type { HealthKitAutoSyncFeature } from '../healthkit/autoSyncCheckpoint';
import type { HealthKitAutoSyncConfigurationResult } from '../healthkit/autoSyncSettings';
import {
  readRecordSyncOnboardingMark,
  writeRecordSyncOnboardingMark,
  type RecordSyncOnboardingMark,
} from './recordSyncOnboardingMark';

/** The same categories and order as Settings > Health data. */
export const recordSyncOnboardingFeatures: readonly HealthKitAutoSyncFeature[] =
  [
    'medications',
    'bloodPressure',
    'sleep',
    'heartRate',
    'restingHeartRate',
    'walkingHeartRateAverage',
    'steps',
    'bodyMass',
    'workouts',
  ];

/** Storage and HealthKit effects used by first-run onboarding. Tests replace it. */
export interface RecordSyncOnboardingPort {
  /** True only when this device can use Health app records. */
  isHealthDataAvailable(): Promise<boolean>;
  /** Categories this device can request; unsupported ones are not shown. */
  supportedFeatures(): readonly HealthKitAutoSyncFeature[];
  readMark(): Promise<RecordSyncOnboardingMark | null>;
  writeMark(mark: RecordSyncOnboardingMark): Promise<void>;
  /** Saved automatic sync opt-ins, as Settings > Health data shows them. */
  readSelection(): Promise<HealthKitAutoSyncFeature[]>;
  /** Saves the selection, asks iOS for read access and runs the first refresh. */
  configure(
    selected: readonly HealthKitAutoSyncFeature[],
    onAuthorizationCompleted: () => void,
  ): Promise<HealthKitAutoSyncConfigurationResult>;
}

// HealthKitBoundary.swift requests medications only on iOS 26 or later.
function medicationsSupported() {
  if (Platform.OS !== 'ios') return false;
  const major = Number.parseInt(String(Platform.Version), 10);
  return Number.isFinite(major) && major >= 26;
}

async function openRepository() {
  const { openLocalStorage } = await import('../storage/secureDatabase');
  return openLocalStorage();
}

export const recordSyncOnboardingPort: RecordSyncOnboardingPort = {
  async isHealthDataAvailable() {
    const { healthKit } = await import('../healthkit');
    return (await healthKit.getAvailability()).status === 'available';
  },
  supportedFeatures() {
    return medicationsSupported()
      ? recordSyncOnboardingFeatures
      : recordSyncOnboardingFeatures.filter(
          feature => feature !== 'medications',
        );
  },
  async readMark() {
    return readRecordSyncOnboardingMark(await openRepository());
  },
  async writeMark(mark) {
    await writeRecordSyncOnboardingMark(await openRepository(), mark, () =>
      new Date().toISOString(),
    );
  },
  async readSelection() {
    const { loadLocalHealthKitAutoSyncSelection } =
      await import('../healthkit/autoSyncLocal');
    return loadLocalHealthKitAutoSyncSelection();
  },
  async configure(selected, onAuthorizationCompleted) {
    const { configureLocalHealthKitAutoSync } =
      await import('../healthkit/autoSyncLocal');
    return configureLocalHealthKitAutoSync(
      selected,
      undefined,
      onAuthorizationCompleted,
    );
  },
};
