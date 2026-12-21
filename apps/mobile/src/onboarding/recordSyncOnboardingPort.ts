import { Platform } from 'react-native';
import type { CalendarAccessState } from '../calendar/types';
import {
  requestSharedCalendarAccessAndSync,
  syncSharedCalendarOnly,
  type SharedCalendarSyncOutcome,
} from '../calendar/sharedCalendarAutoSync';
import type { HealthKitAutoSyncResult } from '../healthkit/autoSync';
import type { HealthKitAutoSyncFeature } from '../healthkit/autoSyncCheckpoint';
import type { HealthKitAutoSyncConfigurationResult } from '../healthkit/autoSyncSettings';
import {
  getHealthKitSyncProgress,
  subscribeHealthKitSyncProgress,
  type HealthKitSyncProgress,
  type HealthKitSyncProgressListener,
} from '../healthkit/syncProgress';
import {
  readCalendarSyncOnboardingMark,
  writeCalendarSyncOnboardingMark,
  type CalendarSyncOnboardingMark,
} from './calendarSyncOnboardingMark';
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

/** Storage, HealthKit, and Calendar effects used by first-run onboarding. Tests replace it. */
export interface RecordSyncOnboardingPort {
  /** True only when this device can use Health app records. */
  isHealthDataAvailable(): Promise<boolean>;
  /** Categories this device can request; unsupported ones are not shown. */
  supportedFeatures(): readonly HealthKitAutoSyncFeature[];
  readMark(): Promise<RecordSyncOnboardingMark | null>;
  writeMark(mark: RecordSyncOnboardingMark): Promise<void>;
  readCalendarMark(): Promise<CalendarSyncOnboardingMark | null>;
  writeCalendarMark(mark: CalendarSyncOnboardingMark): Promise<void>;
  /** Current iOS Calendar access state without prompting, or null if unavailable. */
  readCalendarAccess(): Promise<CalendarAccessState | null>;
  /** Saved automatic sync opt-ins, as Settings > Health data shows them. */
  readSelection(): Promise<HealthKitAutoSyncFeature[]>;
  /** Saves the selection, asks iOS for read access and runs the first refresh. */
  configure(
    selected: readonly HealthKitAutoSyncFeature[],
    onAuthorizationCompleted: () => void,
  ): Promise<HealthKitAutoSyncConfigurationResult>;
  /** Retries HealthKit sync without prompting iOS for authorization again. */
  retryHealthKitSync(
    selected: readonly HealthKitAutoSyncFeature[],
  ): Promise<HealthKitAutoSyncResult>;
  /** Requests EventKit access through the shared controller and awaits the first read. */
  requestCalendarAccessAndSync(
    onAccessResolved?: (access: CalendarAccessState) => void,
  ): Promise<SharedCalendarSyncOutcome>;
  /** Retries Calendar upcoming-events read without prompting iOS again. */
  syncCalendarOnly(): Promise<SharedCalendarSyncOutcome>;
  /** Shared HealthKit per-feature progress snapshot and subscription. */
  getHealthKitProgress(): HealthKitSyncProgress;
  subscribeHealthKitProgress(
    listener: HealthKitSyncProgressListener,
  ): () => void;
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
  async readCalendarMark() {
    return readCalendarSyncOnboardingMark(await openRepository());
  },
  async writeCalendarMark(mark) {
    await writeCalendarSyncOnboardingMark(await openRepository(), mark, () =>
      new Date().toISOString(),
    );
  },
  async readCalendarAccess() {
    const { eventKitCalendarBridge } =
      await import('../calendar/calendarBridge');
    if (!eventKitCalendarBridge.readEventSourceState) return null;
    try {
      return (await eventKitCalendarBridge.readEventSourceState()).access;
    } catch {
      return null;
    }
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
  async retryHealthKitSync(selected) {
    const { retryLocalHealthKitAutoSync } =
      await import('../healthkit/autoSyncLocal');
    return retryLocalHealthKitAutoSync(selected);
  },
  async requestCalendarAccessAndSync(onAccessResolved) {
    const { eventKitCalendarBridge } =
      await import('../calendar/calendarBridge');
    return requestSharedCalendarAccessAndSync(
      eventKitCalendarBridge,
      onAccessResolved,
    );
  },
  async syncCalendarOnly() {
    const { eventKitCalendarBridge } =
      await import('../calendar/calendarBridge');
    return syncSharedCalendarOnly(eventKitCalendarBridge);
  },
  getHealthKitProgress() {
    return getHealthKitSyncProgress();
  },
  subscribeHealthKitProgress(listener) {
    return subscribeHealthKitSyncProgress(listener);
  },
};
