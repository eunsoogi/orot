import type { SqlExecutor } from '@orot/storage';
import type { VisitQuestionHealthContextSource } from '@orot/domain';
import { readHealthContextReport } from '../../healthEvidence/healthContext/reader';
import {
  healthContextRevision,
  type HealthContextScope,
} from '../../healthEvidence/healthContext/scope';
import type { HealthContextReport } from '../../healthEvidence/healthContext/types';
import {
  dateKey,
  dayFormatter,
} from '../../healthEvidence/healthContext/calendarDate';
import { completeVisitHealthContextFacts } from './healthContextFacts';
import { visitPeriodHasData } from './overviewVisitPeriodEmptyProof';
import type { VisitQuestionRefusalReason } from './saveRefusal';

/** What a cited period holds now. */
export interface CitedPeriodContent {
  readonly content: string;
  /** Whether a row was added, removed or edited since the generation. */
  readonly changed: boolean;
  /** The local days that still have a record. The content also names days
   * without one, such as the start of the period or the compared days. */
  readonly recordDates: readonly string[];
}

function periodRecordDates(report: HealthContextReport): readonly string[] {
  const formatter = dayFormatter(report.window.timeZone);
  const occurred = [
    ...report.symptoms.latest.map(entry => entry.effectiveAt),
    ...report.medications.flatMap(entry => [
      entry.firstDoseAt,
      entry.lastDoseAt,
      entry.assertedAt,
    ]),
    ...(report.doseHistory?.records ?? []).map(entry => entry.effectiveAt),
  ].map(at => Date.parse(at ?? ''));
  return [
    ...report.quantities.flatMap(series =>
      series.days.filter(day => day.samples > 0).map(day => day.date),
    ),
    ...report.sleep.filter(day => day.sampleCount > 0).map(day => day.date),
    ...occurred.filter(Number.isFinite).map(at => dateKey(formatter, at)),
  ];
}

/** A period that got or lost a row is still the cited period while it has data.
 * The caller then checks the quoted dates and values against this content. */
export function currentCitedPeriod(
  scope: HealthContextScope,
  citedRevision: string,
  report: HealthContextReport,
): CitedPeriodContent | { readonly refused: VisitQuestionRefusalReason } {
  const changed = healthContextRevision(scope, report) !== citedRevision;
  if (changed && !report.typedHeartRate && !visitPeriodHasData(report))
    return { refused: 'source_deleted' };
  return {
    content: completeVisitHealthContextFacts(scope, report),
    changed,
    recordDates: periodRecordDates(report),
  };
}

/** Reads the period inside the transaction that saves the question, so that no
 * record can change between this read and the write. */
export async function readCitedPeriod(
  tx: SqlExecutor,
  source: VisitQuestionHealthContextSource,
) {
  return currentCitedPeriod(
    source.scope,
    source.revision,
    await readHealthContextReport(tx, source.scope.window, [
      source.scope.topic,
    ]),
  );
}
