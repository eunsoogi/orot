import type { DailyReportContext } from '@orot/domain';
import type { DailyReportCalendarWindow } from '../../healthEvidence/healthContext/dailyReportWindow';
import type { prepareReportCalendar } from './dailyReportSystemCalendar';
import type { DailyReportSnapshotResult } from '../../healthEvidence/healthContext/dailyReportSnapshotResult';
import type { prepareDailyReportFacts } from './dailyReportPreparedFacts';
import { dailyReportAnalysis, reportObservations } from './dailyReportAnalysis';
import { heartDuringWorkoutClaim } from './heartDuringWorkoutClaim';
import {
  dailyReportMealCitations,
  withDailyReportSupplement,
  type DailyReportSupplement,
} from './dailyReportSupplement';

export type DailyReportSelectedFacts = {
  status: 'selected';
  selection: {
    status: 'selected';
    indexes: number[];
  };
  snapshot: DailyReportSnapshotResult;
  prepared: Awaited<ReturnType<typeof prepareDailyReportFacts>>;
};

/** Materialize only the selection's admitted inputs. This step neither reads
 * live evidence nor publishes the candidate. Publication validates it first. */
export function dailyReportResult(
  { selection, snapshot, prepared }: DailyReportSelectedFacts,
  context: DailyReportContext,
  calendar: DailyReportCalendarWindow,
  generatedAt: string,
  external?: Awaited<ReturnType<typeof prepareReportCalendar>>,
  supplement?: DailyReportSupplement,
) {
  const sources = snapshot.sourceSnapshot.records.slice(
    0,
    snapshot.values.length,
  );
  const { required, factSourceIndexes, facts, baselineFacts, sleepFacts } =
    prepared;
  return {
    schemaVersion: 1 as const,
    identity: context.identity,
    generatedAt,
    observations: [
      ...reportObservations(facts, required, selection.indexes).filter(
        item => !item.sourceReferences.every(ref => ref.source === 'meal'),
      ),
      ...dailyReportMealCitations(supplement),
    ],
    // Save dated facts and app-only notices without sending those notices.
    supportedContext: withDailyReportSupplement(
      dailyReportAnalysis(
        snapshot.values,
        sources,
        selection.indexes.flatMap(index => factSourceIndexes[index] ?? []),
        baselineFacts,
        external?.facts ?? [],
        heartDuringWorkoutClaim(
          snapshot.values,
          sources,
          // A fact that sums up several samples is no single measurement.
          selection.indexes.flatMap(index =>
            factSourceIndexes[index]?.length === 1
              ? factSourceIndexes[index]
              : [],
          ),
          calendar.dataWindow,
        ),
        sleepFacts,
        calendar,
      ),
      supplement,
    ),
    coverage: context.sourceSnapshot.coverage,
    focusedPresentation: true as const,
    followUpQuestions: [],
  };
}
