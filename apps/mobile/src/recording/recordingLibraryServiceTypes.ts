import type { RecordRepository } from '@orot/storage';
import type { RecordingDeletionTimingProbe } from './recordingDeletionTiming';
import type { RecordingSourceRecord } from './recordingTypes';

/** Shared library contracts; the optional probe carries timings without recording identity or content. */
export type RecordingTranscriptReviewState =
  'notTranscribed' | 'unreviewed' | 'needsReview' | 'reviewed' | 'unavailable';

/** The confirmed deletion again, for a recording whose marks are committed. */
export interface StoppedRecordingDeletion {
  finishStoppedDeletion(
    sourceId: string,
    records: RecordRepository,
    verify: () => void,
  ): Promise<RecordingDeletionResult>;
}

/** `afterDeletion`: only read again what a deletion left, without trying to
 * finish it. */
export interface RecordingListOptions {
  readonly afterDeletion?: boolean;
}

export interface RecordingLibrarySummary {
  readonly source: RecordingSourceRecord;
  readonly durationMs: number | null;
  readonly transcriptReviewState: RecordingTranscriptReviewState;
}

export interface RecordingDeletionResult {
  readonly audioCleanupPending: boolean;
}

export interface RecordingAudioDeletion {
  reconcile(sourceIds: readonly string[]): Promise<void>;
  stage(sourceId: string): Promise<void>;
  restore(sourceId: string): Promise<void>;
  commit(sourceId: string): Promise<void>;
}

/** The optional commit receipt is for presentation only; the queue still owns audio cleanup. */
export interface RecordingLibraryService {
  list(): Promise<readonly RecordingSourceRecord[]>;
  readonly listSummaries?: (
    options?: RecordingListOptions,
  ) => Promise<readonly RecordingLibrarySummary[]>;
  readonly listOwnedSummaries?: (options?: RecordingListOptions) => Promise<{
    readonly owner: RecordRepository;
    readonly summaries: readonly RecordingLibrarySummary[];
  }>;
  readonly deleteRecordingFromDetail?: (
    sourceId: string,
  ) => Promise<RecordingDeletionResult>;
  deleteRecording(
    sourceId: string,
    timingProbe?: RecordingDeletionTimingProbe,
  ): Promise<RecordingDeletionResult>;
  readonly deleteRecordingWithCommit?: (
    sourceId: string,
    onCommitted: () => void,
    timingProbe?: RecordingDeletionTimingProbe,
  ) => Promise<RecordingDeletionResult>;
}
