import { useSyncExternalStore } from 'react';
import {
  getHealthKitSyncProgress,
  subscribeHealthKitSyncProgress,
  type HealthKitSyncProgress,
} from './syncProgress';

const subscribe = (onChange: () => void) =>
  subscribeHealthKitSyncProgress(() => onChange());

/** Shared by Settings and onboarding; mounting mid-run starts from the current snapshot. */
export function useHealthKitSyncProgress(): HealthKitSyncProgress {
  return useSyncExternalStore(subscribe, getHealthKitSyncProgress);
}
