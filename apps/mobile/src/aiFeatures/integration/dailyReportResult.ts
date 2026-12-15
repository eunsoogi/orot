import type { DailyReportContext } from '@orot/domain';
import type { DailyReportCalendarWindow } from '../../healthEvidence/healthContext/dailyReportWindow';
import type { prepareReportCalendar } from './dailyReportSystemCalendar';
import type { selectCurrentDailyReportFacts } from './dailyReportCurrentSelection';
import { dailyReportAnalysis, reportObservations } from './dailyReportAnalysis';
import { reportModelClaims } from './dailyReportModelAnalysis';
import {
  withDailyReportSupplement,
  type DailyReportSupplement,
} from './dailyReportSupplement';

export type DailyReportSelectedFacts = Extract<
  Awaited<ReturnType<typeof selectCurrentDailyReportFacts>>,
  { status: 'selected' }
>;

/** Materialize only the selection's re-proven inputs. This step neither reads
 * live evidence nor publishes the candidate. Publication validates it first. */
export function dailyReportResult(
  { selection, snapshot, prepared }: DailyReportSelectedFacts,
  context: DailyReportContext,
  calendar: DailyReportCalendarWindow,
  generatedAt: string,
  external?: Awaited<ReturnType<typeof prepareReportCalendar>>,
  supplement?: DailyReportSupplement,
) {
  const { required, factSourceIndexes, facts, baselineFacts, sleepFacts } =
    prepared;
  return {
    schemaVersion: 1 as const,
    identity: context.identity,
    generatedAt,
    observations: reportObservations(facts, required, selection.indexes),
    // Save dated facts and app-only notices without sending those notices.
    supportedContext: withDailyReportSupplement(
      dailyReportAnalysis(
        snapshot.values,
        snapshot.sourceSnapshot.records.slice(0, snapshot.values.length),
        selection.indexes.flatMap(index => factSourceIndexes[index] ?? []),
        baselineFacts,
        external?.facts ?? [],
        reportModelClaims(selection.analysis, facts),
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
