/** The closed names of the startup trace. `ColdOverviewRecord.swift` accepts the
 * same names and drops every other receipt, so a value or text cannot be kept. */
export type ColdOverviewLane =
  | 'entry'
  | 'database'
  | 'ordinary'
  | 'recentChanges'
  | 'deferredSteps'
  | 'visitQuestions'
  | 'nextVisit'
  | 'workoutHeart'
  | 'savedReports'
  | 'possibility';
export type ColdOverviewStage =
  | 'owner'
  | 'foreground'
  | 'key'
  | 'protection'
  | 'writer'
  | 'admission'
  | 'read'
  | 'projection'
  | 'publication'
  | 'commit'
  | 'reveal'
  | 'answer';
export type ColdOverviewOutcome =
  | 'started'
  | 'completed'
  | 'failed'
  | 'discarded'
  | 'unavailable'
  | 'ready'
  | 'verified-empty'
  | 'bypassed'
  | 'expired';
export type ColdOverviewReceipt = Readonly<{
  lane: ColdOverviewLane;
  stage: ColdOverviewStage;
  outcome: ColdOverviewOutcome;
  attempt: number;
  elapsedMs: number;
}>;
