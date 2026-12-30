import type { DailyReportHistoricalDisplayProof } from './dailyReportHistoricalDisplayProof';
import type { RecordKind } from '@orot/storage';
import type { validateDailyReportCompletion } from './dailyReportValidation';

/** Bind every snapshot source to the local row whose fingerprint is its revision. */
export interface DailyReportLineage {
  readonly source: string;
  readonly recordId: string;
  readonly kind: RecordKind | 'manual_history' | 'reviewed_memory';
  readonly localId: string;
  readonly revision: string;
}

export interface DailyReportSave {
  readonly runId: string;
  readonly context: unknown;
  readonly result: unknown;
  readonly lineage: readonly DailyReportLineage[];
  readonly historicalDisplayProof?: DailyReportHistoricalDisplayProof;
  readonly mode:
    | { readonly kind: 'initial' }
    | { readonly kind: 'revise'; readonly expectedRunId: string | null };
}

/** `superseded`: another report of the day became the current one meanwhile. */
export type DailyReportSaveStatus =
  'saved' | 'reused' | 'superseded' | 'deleted' | 'error' | 'cancelled';

type ValidatedDailyReport = NonNullable<
  ReturnType<typeof validateDailyReportCompletion>
>;

/** Only a current report exposes prose and its source lineage to readers. */
export type DailyReportLookup = (
  | { status: 'missing' | 'deleted' | 'error' }
  | {
      status: 'stale';
      runId: string;
      revision: number;
      sourceStatus: 'stale' | 'deleted';
    }
  | (ValidatedDailyReport & {
      status: 'saved';
      runId: string;
      revision: number;
      lineage: DailyReportLineage[];
      /** Only a tapped link gets this: a cited record is gone, and the saved
       * report still lists its links. The report is closed to every new use. */
      recordRemoved?: true;
    })
) & {
  /** Exact database for a saved or verified-empty Overview presentation. */
  readonly presentationOwner?: () => boolean;
};
