import { useEffect, useRef } from 'react';
import { AccessibilityInfo } from 'react-native';
import type { HealthKitAutoSyncFeature } from '../healthkit/autoSyncCheckpoint';
import type { HealthKitSyncProgress } from '../healthkit/syncProgress';
import { t } from '../i18n';
import type { SyncProgressViewState } from './recordSyncAuthorization';

export function countHealthSucceeded(
  progress: HealthKitSyncProgress,
  selected: ReadonlySet<HealthKitAutoSyncFeature>,
): number {
  let count = 0;
  for (const item of progress.features) {
    if (
      selected.has(item.feature) &&
      (item.state === 'complete' || item.state === 'noChange')
    ) {
      count += 1;
    }
  }
  return count;
}

export function hasTrackedHealthProgress(
  progress: HealthKitSyncProgress,
  selected: ReadonlySet<HealthKitAutoSyncFeature>,
): boolean {
  return progress.features.some(item => selected.has(item.feature));
}

/**
 * Announces iOS VoiceOver milestones for initial sync without repeating on
 * intermediate ring animation frames. Skips the final `total/total` count when
 * entering `completed` so the completion phrase is spoken cleanly once.
 */
export function useRecordSyncAnnouncements(
  progress: SyncProgressViewState | null,
) {
  const announced = useRef({
    attempt: 0,
    preparing: false,
    succeeded: 0,
    slow: false,
    terminal: '' as '' | 'completed' | 'partialFailure',
  });

  useEffect(() => {
    if (!progress) return;
    if (announced.current.attempt !== progress.attempt) {
      announced.current = {
        attempt: progress.attempt,
        preparing: false,
        succeeded: 0,
        slow: false,
        terminal: '',
      };
    }
    const state = announced.current;
    if (progress.stage === 'preparing' && !state.preparing) {
      state.preparing = true;
      AccessibilityInfo.announceForAccessibility(
        t('onboarding.sync.progressPreparing'),
      );
    } else if (
      progress.stage === 'syncing' &&
      progress.succeeded > state.succeeded &&
      progress.succeeded < progress.total
    ) {
      state.succeeded = progress.succeeded;
      AccessibilityInfo.announceForAccessibility(
        t('onboarding.sync.progressCount', {
          total: progress.total,
          completed: progress.succeeded,
        }),
      );
    }
    if (progress.slow && !state.slow) {
      state.slow = true;
      AccessibilityInfo.announceForAccessibility(t('onboarding.sync.slowNote'));
    }
    if (progress.stage === 'completed' && state.terminal !== 'completed') {
      state.terminal = 'completed';
      AccessibilityInfo.announceForAccessibility(
        t('onboarding.sync.completedTitle'),
      );
    } else if (
      progress.stage === 'partialFailure' &&
      state.terminal !== 'partialFailure'
    ) {
      state.terminal = 'partialFailure';
      AccessibilityInfo.announceForAccessibility(
        t('onboarding.sync.partialFailureMessage'),
      );
    }
  }, [progress]);
}
