import type { DailyScopedWriterReceipt } from '../healthEvidence/healthContext/dailyReportScopedProofRegistry';
import type { DailyReportContext } from '@orot/domain';
import type { DailyReportHistoricalDisplayProof } from './dailyReportHistoricalDisplayProof';
import type { DailyReportSaveStatus } from './dailyReportSaveCancellation';
import type { RecordKind, SqlExecutor } from '@orot/storage';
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

/** Optional DB-owned refresh supplies proof from the current write transaction. */
export interface DailyReportSaveOptions {
  readonly mutationReproof?: true;
  /** The owner is read synchronously at the native commit boundary. */
  readonly current?: () => boolean;
  /** Revalidate already disclosed linked inputs on the same writer, not in a nested transaction. */
  readonly additionalCurrent?: (tx: SqlExecutor) => Promise<boolean>;
  readonly liveScopedReproof?: (
    tx: SqlExecutor,
  ) => Promise<DailyScopedWriterReceipt | null>;
  readonly refreshInsideSave?: (
    tx: SqlExecutor,
  ) => Promise<Pick<
    DailyReportContext['sourceSnapshot'],
    'mutationGeneration' | 'revision'
  > | null>;
}

export interface DailyReportSaveResult {
  readonly status: DailyReportSaveStatus;
  readonly mutationOnly?: true;
  readonly refreshedContext?: DailyReportContext;
}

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
