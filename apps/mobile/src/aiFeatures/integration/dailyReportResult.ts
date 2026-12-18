import type { DailyReportContext } from '@orot/domain';
import { createDailyReportContext } from '../../healthEvidence/healthContext/dailyReportContext';
import type { DailyReportCalendarWindow } from '../../healthEvidence/healthContext/dailyReportWindow';
import type { prepareReportCalendar } from './dailyReportSystemCalendar';
import type { selectCurrentDailyReportFacts } from './dailyReportCurrentSelection';
import { dailyReportAnalysis, reportObservations } from './dailyReportAnalysis';
import { reportModelClaims } from './dailyReportModelAnalysis';
import {
  dailyReportMealCitations,
  dailyReportRevision,
  withDailyReportSupplement,
  type DailyReportSupplement,
} from './dailyReportSupplement';

export type DailyReportSelectedFacts = Extract<
  Awaited<ReturnType<typeof selectCurrentDailyReportFacts>>,
  { status: 'selected' }
>;

/** Keep the dispatched records and coverage. Only the generation and revision
 * come from the local snapshot confirmed for this publication. */
export function dailyReportPublicationContext(
  { sourceSnapshot }: DailyReportSelectedFacts['prepared'],
  proven: DailyReportSelectedFacts['proven'],
  provider: DailyReportContext['provider'],
  calendar: DailyReportCalendarWindow,
  external?: Awaited<ReturnType<typeof prepareReportCalendar>>,
  supplement?: DailyReportSupplement,
) {
  return createDailyReportContext(
    calendar,
    {
      ...sourceSnapshot,
      mutationGeneration: proven.sourceSnapshot.mutationGeneration,
      revision: dailyReportRevision(
        proven.sourceSnapshot.revision,
        external,
        supplement,
      ),
    },
    provider,
    external?.binding,
  );
}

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
