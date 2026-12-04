import type {
  RecordingDeletionTimingMark,
  RecordingDeletionTimingOutcome,
  RecordingDeletionTimingSpan,
} from './recordingDeletionTiming';

export interface RecordingDeletionTimingEvent {
  readonly stage: RecordingDeletionTimingMark | RecordingDeletionTimingSpan;
  readonly phase: 'mark' | 'begin' | 'end';
  readonly elapsedMs: number;
  readonly outcome?: RecordingDeletionTimingOutcome;
}

export interface RecordingDeletionTimingReport {
  readonly schema: 'orot.recording-deletion-timing.v1';
  readonly clock: 'performance.now';
  readonly unit: 'ms';
  readonly complete: boolean;
  readonly succeeded: boolean;
  readonly events: readonly RecordingDeletionTimingEvent[];
  readonly durationsMs: {
    readonly confirmationToProgress: number | null;
    readonly confirmationToBusySettled?: number | null;
    readonly committedBusyDuration?: number | null;
    /** Absent from earlier v1 samples; it includes only acquisition of the library's serial queue. */
    readonly libraryQueueWait: number | null;
    readonly sourceRead: number | null;
    readonly stopCheck: number | null;
    readonly audioStaging: number | null;
    readonly memoryOpen: number | null;
    readonly memoryQueueWait?: number | null;
    readonly memoryProvenanceScan?: number | null;
    readonly derivedDataCleanup: number | null;
    readonly databaseDeleteCommit: number | null;
    /** Successful durable deletion, timed separately from the React list commit. */
    readonly confirmationToDatabaseCommit?: number | null;
    readonly databaseCommitToListRefresh?: number | null;
    readonly audioCleanup: number | null;
    readonly audioCleanupToListRefresh: number | null;
    readonly confirmationToListRefresh: number | null;
    readonly listSummaryRead: number | null;
  };
}

/** Required service spans in execution order for a complete sample. */
export const orderedRecordingDeletionStageEvents: ReadonlyArray<
  readonly [
    RecordingDeletionTimingEvent['stage'],
    RecordingDeletionTimingEvent['phase'],
  ]
> = [
  ['source-read', 'begin'],
  ['source-read', 'end'],
  ['stop-check', 'begin'],
  ['stop-check', 'end'],
  ['audio-staging', 'begin'],
  ['audio-staging', 'end'],
  ['memory-open', 'begin'],
  ['memory-open', 'end'],
  ['derived-data-cleanup', 'begin'],
  ['derived-data-cleanup', 'end'],
  ['database-delete-commit', 'begin'],
  ['database-delete-commit', 'end'],
  ['audio-cleanup', 'begin'],
  ['audio-cleanup', 'end'],
];
