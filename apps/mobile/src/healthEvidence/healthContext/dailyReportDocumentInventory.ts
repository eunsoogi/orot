import { sqliteFailureLabel } from '../../storage/storageFailureDetail';
import type { EvidenceCandidateScope } from '../evidenceCandidateScope';

export const unavailableDocumentInventory = 'document_inventory_unavailable';
export const unavailableOutsideDayCount =
  'document_outside_day_count_unavailable';

export type DailyReportDocumentReadOptions = Readonly<{
  independentEvidence: boolean;
  signal?: AbortSignal;
}>;

/** Transient lock only; a scoped, cancelled, or document-dependent read stays required. */
export async function readOptionalDailyDocumentInventory<T>(
  scope: EvidenceCandidateScope,
  options: DailyReportDocumentReadOptions,
  read: () => Promise<T>,
): Promise<T | null> {
  const optional = () =>
    !options.signal?.aborted &&
    options.independentEvidence &&
    !scope.sourceIds &&
    !scope.selection;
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
