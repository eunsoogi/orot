import type { AggregateSyncStatusOrder } from './aggregateSyncStatusOrder';
import type { HealthKitAutoSyncResult } from './autoSync';
import { saveHealthKitAutoSyncStatus } from './autoSyncCheckpoint';
import type { RunHealthKitAutoSyncOptions } from './autoSyncFeature';
import { reportHealthImportDiagnostic } from './healthImportDiagnostic';
import {
  isHealthKitSyncProgressPublisherCurrent,
  type HealthKitSyncProgressPublisher,
} from './syncProgress';

export async function saveAutoSyncStatusReceipt(
  result: HealthKitAutoSyncResult,
  options: RunHealthKitAutoSyncOptions,
  settleStatus: AggregateSyncStatusOrder,
  publish: HealthKitSyncProgressPublisher,
): Promise<HealthKitAutoSyncResult | undefined> {
  if (result.status === 'skipped') return result;
  const current = () =>
    options.progressOwnerCurrent?.() !== false &&
    isHealthKitSyncProgressPublisherCurrent(publish);
  const failed = {
    status: 'retryable' as const,
    attemptedFeatures: result.attemptedFeatures,
  };
  let settledAt: string | undefined;
  for (let attempt = 0; attempt < 2; attempt++) {
    if (!current() || settleStatus.superseded()) return;
    try {
      settledAt ??= options.now();
      const timestamp = settledAt;
      // Retry only the same status receipt, never another HealthKit read.
      const receipt = await saveHealthKitAutoSyncStatus(
        options.repository,
        result.status,
        () => timestamp,
        current,
        settleStatus,
      );
      return receipt === 'committed' && current() ? result : undefined;
    } catch {
      if (!current() || settleStatus.superseded()) return;
      if (attempt === 1) break;
    }
  }
  reportHealthImportDiagnostic('status_write_failed');
  return failed;
}
