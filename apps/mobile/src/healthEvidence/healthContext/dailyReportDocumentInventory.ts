import type { DailySnapshotMembership } from './dailyReportSourceMembership';
import { sqliteFailureLabel } from '../../storage/storageFailureDetail';
import type { EvidenceCandidateScope } from '../evidenceCandidateScope';
import type { DailyReportSnapshotResult } from './dailyReportSnapshotResult';

export const unavailableDocumentInventory = 'document_inventory_unavailable';
export const unavailableOutsideDayCount =
  'document_outside_day_count_unavailable';

export type OmittedDailyDocumentRead = 'inventory' | 'outside-day-count';

export type DailyReportDocumentReadOptions = Readonly<{
  independentEvidence: boolean;
  signal?: AbortSignal;
  reproveOmission?: OmittedDailyDocumentRead;
  membership?: DailySnapshotMembership;
}>;

const omissions = new WeakMap<
  DailyReportSnapshotResult,
  OmittedDailyDocumentRead
>();

/** Only freshly read, app-owned snapshots can carry this transient shape into reproof. */
export function recordDailyDocumentOmission(
  snapshot: DailyReportSnapshotResult,
) {
  const docs = snapshot.sourceSnapshot.coverage.find(
    item => item.source === 'medical_document',
  );
  if (
    docs?.status === 'unknown' &&
    docs.limitationCodes.includes(unavailableDocumentInventory)
  ) {
    omissions.set(snapshot, 'inventory');
  } else if (docs?.limitationCodes.includes(unavailableOutsideDayCount)) {
    omissions.set(snapshot, 'outside-day-count');
  }
  return snapshot;
}

export function dailyDocumentOmissionFor(snapshot: DailyReportSnapshotResult) {
  return omissions.get(snapshot);
}

/** Transient lock only; a scoped, cancelled, or document-dependent read stays required. */
export async function readOptionalDailyDocumentInventory<T>(
  kind: OmittedDailyDocumentRead,
  scope: EvidenceCandidateScope,
  options: DailyReportDocumentReadOptions,
  read: () => Promise<T>,
): Promise<T | null> {
  const optional = () =>
    !options.signal?.aborted &&
    options.independentEvidence &&
    !scope.sourceIds &&
    !scope.selection;
  if (options.reproveOmission === kind && optional()) return null;
  try {
    return await read();
  } catch (error) {
    const failure = sqliteFailureLabel(error);
    if (
      optional() &&
      (failure === 'BUSY' ||
        failure === 'LOCKED' ||
        failure === 'CODE_5' ||
        failure === 'CODE_6')
    )
      return null;
    throw error;
  }
}
